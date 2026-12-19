// Extension lib defines
#define EXTENSION_NAME portalsdk
#define LIB_NAME "portalsdk"
#define MODULE_NAME LIB_NAME

// Defold SDK
#include <dmsdk/sdk.h>
#define DLIB_LOG_DOMAIN LIB_NAME

#if defined(DM_PLATFORM_HTML5)

#include <emscripten.h>
#include <string.h>
#include <dmsdk/dlib/array.h>

//----------------------------------------
//-- Answers
//----------------------------------------

// The Lua callbacks of one method still waiting for the page's answer, oldest first. The JS side
// (lib/web/portalsdk.js) answers every call once, in call order per method, a failed one too, so a
// call never takes another's answer and none waits forever when two overlap. Before, one callback
// per method was kept: a second call replaced the first, and a failed request answered nothing.
struct PendingCalls
{
    dmArray<dmScript::LuaCallbackInfo*> m_Waiting;
};

// Queues the callback function at the given stack index of the Lua call.
static void AddCall(PendingCalls& calls, lua_State* L, int index)
{
    if (calls.m_Waiting.Full())
    {
        calls.m_Waiting.OffsetCapacity(4);
    }
    calls.m_Waiting.Push(dmScript::CreateCallback(L, index));
}

// The oldest waiting callback, taken off the queue; 0 when none waits or it can no longer be called.
static dmScript::LuaCallbackInfo* TakeCall(PendingCalls& calls)
{
    if (calls.m_Waiting.Empty())
    {
        return 0;
    }
    dmScript::LuaCallbackInfo* callback = calls.m_Waiting[0];
    for (uint32_t i = 1; i < calls.m_Waiting.Size(); ++i)
    {
        calls.m_Waiting[i - 1] = calls.m_Waiting[i];
    }
    calls.m_Waiting.Pop();
    if (!dmScript::IsCallbackValid(callback))
    {
        dmLogError("PortalSDK callback is invalid. Use callback function as an argument.");
        return 0;
    }
    return callback;
}

static void FinishAnswer(lua_State* L, dmScript::LuaCallbackInfo* callback)
{
    int numOfArgs = 2;
    int ret = dmScript::PCall(L, numOfArgs, 0);
    (void)ret;

    dmScript::TeardownCallback(callback);
    dmScript::DestroyCallback(callback);
}

// Calls the oldest waiting callback with (self, data): the JSON decoded, or nil when the call failed.
static void AnswerJson(PendingCalls& calls, const char* data, const int length)
{
    dmScript::LuaCallbackInfo* callback = TakeCall(calls);
    if (callback == 0)
    {
        return;
    }
    lua_State* L = dmScript::GetCallbackLuaContext(callback);

    DM_LUA_STACK_CHECK(L, 0);

    if (!dmScript::SetupCallback(callback))
    {
        return;
    }

    if (data == 0)
    {
        lua_pushnil(L);
    }
    else
    {
        dmScript::JsonToLua(L, data, length);
    }

    FinishAnswer(L, callback);
}

static void AnswerBool(PendingCalls& calls, const bool value)
{
    dmScript::LuaCallbackInfo* callback = TakeCall(calls);
    if (callback == 0)
    {
        return;
    }
    lua_State* L = dmScript::GetCallbackLuaContext(callback);

    DM_LUA_STACK_CHECK(L, 0);

    if (!dmScript::SetupCallback(callback))
    {
        return;
    }

    lua_pushboolean(L, value);

    FinishAnswer(L, callback);
}

// A string, or nil for none or an empty one.
static void AnswerString(PendingCalls& calls, const char* value)
{
    dmScript::LuaCallbackInfo* callback = TakeCall(calls);
    if (callback == 0)
    {
        return;
    }
    lua_State* L = dmScript::GetCallbackLuaContext(callback);

    DM_LUA_STACK_CHECK(L, 0);

    if (!dmScript::SetupCallback(callback))
    {
        return;
    }

    if (value == 0 || strcmp(value, "") == 0)
    {
        lua_pushnil(L);
    }
    else
    {
        lua_pushstring(L, value);
    }

    FinishAnswer(L, callback);
}

//----------------------------------------
//-- Startup Events
//----------------------------------------
extern "C" void gameReady();
static int GameReady(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);

    gameReady();

    lua_pushnil(L);

    return 1;
}
//----------------------------------------
//-- Advertisement
//----------------------------------------

typedef void (*IsAdEnabledCallback)(const bool enabled);
extern "C" bool isAdEnabled(IsAdEnabledCallback callback);
static PendingCalls isAdEnabledCalls;
static void PortalSDK_IsAdEnabledCallback(const bool enabled)
{
    AnswerBool(isAdEnabledCalls, enabled);
}
static int IsAdEnabled(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    AddCall(isAdEnabledCalls, L, 1);

    isAdEnabled((IsAdEnabledCallback)PortalSDK_IsAdEnabledCallback);

    return 0;
}

// Obsolete
extern "C" bool isAdRunning();
static int IsAdRunning(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);

    bool result = isAdRunning();

   lua_pushboolean(L, result);

    return 1;
}

// Obsolete
extern "C" void reloadAd();
static int ReloadAd(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);
    reloadAd();

    lua_pushnil(L);

    return 1;
}

typedef void (*RequestAdCallback)(const bool success);
extern "C" bool requestAd(RequestAdCallback callback, const char* placementId);
static PendingCalls requestAdCalls;
static void PortalSDK_RequestAdCallback(const bool success)
{
    AnswerBool(requestAdCalls, success);
}
static int RequestAd(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }
    
    DM_LUA_STACK_CHECK(L, 0);

    const char* placementId = luaL_optstring(L, 2, 0);

    AddCall(requestAdCalls, L, 1);

    requestAd((RequestAdCallback)PortalSDK_RequestAdCallback, placementId);

    return 0;
}

typedef void (*RequestRewardAdCallback)(const bool success);
extern "C" bool requestRewardAd(RequestRewardAdCallback callback, const char* placementId);
static PendingCalls requestRewardAdCalls;
static void PortalSDK_RequestRewardAdCallback(const bool success)
{
    AnswerBool(requestRewardAdCalls, success);
}
static int RequestRewardAd(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    const char* placementId = luaL_optstring(L, 2, 0);

    AddCall(requestRewardAdCalls, L, 1);

    requestRewardAd((RequestRewardAdCallback)PortalSDK_RequestRewardAdCallback, placementId);

    return 0;
}

typedef void (*SetOnAdStartCallback)(const bool success);
extern "C" void setOnAdStart(SetOnAdStartCallback callback);
static dmScript::LuaCallbackInfo* setOnAdStartCallback = 0x0;
static void PortalSDK_SetOnAdStartCallback(const bool success)
{
    if (!dmScript::IsCallbackValid(setOnAdStartCallback))
    {
        dmLogError("PortalSDK callback is invalid. Use callback function as an argument.");
        return;
    }

    // Callback invoke...
    lua_State* L = dmScript::GetCallbackLuaContext(setOnAdStartCallback);

    DM_LUA_STACK_CHECK(L, 0);

    if (!dmScript::SetupCallback(setOnAdStartCallback))
    {
        return;
    }

    lua_pushboolean(L, success);

    int numOfArgs = 2;
    int ret = dmScript::PCall(L, numOfArgs, 0);
    (void)ret;

    dmScript::TeardownCallback(setOnAdStartCallback);

}

static int SetOnAdStart(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    if (setOnAdStartCallback != 0x0)
    {
        dmScript::DestroyCallback(setOnAdStartCallback);
        setOnAdStartCallback = 0x0;
    }

    setOnAdStartCallback = dmScript::CreateCallback(L, 1);

    setOnAdStart((SetOnAdStartCallback)PortalSDK_SetOnAdStartCallback);

    return 0;
}

extern "C" void clearOnAdStart();
static int ClearOnAdStart(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 0);

    if (setOnAdStartCallback != 0x0)
    {
        dmScript::DestroyCallback(setOnAdStartCallback);
        setOnAdStartCallback = 0x0;
    }

    clearOnAdStart();

    return 0;
}

typedef void (*SetOnAdEndCallback)(const bool success);
extern "C" void setOnAdEnd(SetOnAdEndCallback callback);
static dmScript::LuaCallbackInfo* setOnAdEndCallback = 0x0;
static void PortalSDK_SetOnAdEndCallback(const bool success)
{
    if (!dmScript::IsCallbackValid(setOnAdEndCallback))
    {
        dmLogError("PortalSDK callback is invalid. Use callback function as an argument.");
        return;
    }

    // Callback invoke...
    lua_State* L = dmScript::GetCallbackLuaContext(setOnAdEndCallback);

    DM_LUA_STACK_CHECK(L, 0);

    if (!dmScript::SetupCallback(setOnAdEndCallback))
    {
        return;
    }

    lua_pushboolean(L, success);

    int numOfArgs = 2;
    int ret = dmScript::PCall(L, numOfArgs, 0);
    (void)ret;

    dmScript::TeardownCallback(setOnAdEndCallback);

}

static int SetOnAdEnd(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    if (setOnAdEndCallback != 0x0)
    {
        dmScript::DestroyCallback(setOnAdEndCallback);
        setOnAdEndCallback = 0x0;
    }

    setOnAdEndCallback = dmScript::CreateCallback(L, 1);

    setOnAdEnd((SetOnAdEndCallback)PortalSDK_SetOnAdEndCallback);

    return 0;
}

extern "C" void clearOnAdEnd();
static int ClearOnAdEnd(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 0);

    if (setOnAdEndCallback != 0x0)
    {
        dmScript::DestroyCallback(setOnAdEndCallback);
        setOnAdEndCallback = 0x0;
    }

    clearOnAdEnd();

    return 0;
}

//----------------------------------------
//-- SDK Information
//----------------------------------------
extern "C" const char* getVersion();
static int GetVersion(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);

    const char* result = getVersion();

    if (result == 0 || strcmp(result, "") == 0) {
        lua_pushnil(L);
    } else {
        lua_pushstring(L, result);
    }

    return 1;
}
//----------------------------------------
//-- Per-App Information
//----------------------------------------;
typedef void (*GetConfigCallback)(const char* data, const int length);
extern "C" const char* getConfig(GetConfigCallback callback);
static PendingCalls getConfigCalls;
static void PortalSDK_GetConfigCallback(const char* data, const int length)
{
    AnswerJson(getConfigCalls, data, length);
}
static int GetConfig(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }
    
    DM_LUA_STACK_CHECK(L, 0);

    AddCall(getConfigCalls, L, 1);

    getConfig((GetConfigCallback)PortalSDK_GetConfigCallback);

    return 0;
}
//----------------------------------------
//-- User
//----------------------------------------
typedef void (*GetProfileCallback)(const char* data, const int length);
extern "C" const char* getProfile(GetProfileCallback callback);
static PendingCalls getProfileCalls;
static void PortalSDK_GetProfileCallback(const char* data, const int length)
{
    AnswerJson(getProfileCalls, data, length);
}
static int GetProfile(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    AddCall(getProfileCalls, L, 1);

    getProfile((GetProfileCallback)PortalSDK_GetProfileCallback);

    return 0;
}

//----------------------------------------
typedef void (*GetBalanceCallback)(const char* data, const int length);
extern "C" const char* getBalance(GetBalanceCallback callback);
static PendingCalls getBalanceCalls;
static void PortalSDK_GetBalanceCallback(const char* data, const int length)
{
    AnswerJson(getBalanceCalls, data, length);
}
static int GetBalance(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    AddCall(getBalanceCalls, L, 1);

    getBalance((GetBalanceCallback)PortalSDK_GetBalanceCallback);

    return 0;
}

//----------------------------------------
typedef void (*GetBalanceCoinsCallback)(const char* data, const int length);
extern "C" const char* getBalanceCoins(GetBalanceCoinsCallback callback);
static PendingCalls getBalanceCoinsCalls;
static void PortalSDK_GetBalanceCoinsCallback(const char* data, const int length)
{
    AnswerJson(getBalanceCoinsCalls, data, length);
}
static int GetBalanceCoins(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    AddCall(getBalanceCoinsCalls, L, 1);

    getBalanceCoins((GetBalanceCoinsCallback)PortalSDK_GetBalanceCoinsCallback);

    return 0;
}



extern "C" const char* getLocale();
static int GetLocale(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);

    const char* result = getLocale();

    if (result == 0 || strcmp(result, "") == 0) {
        lua_pushnil(L);
    } else {
        lua_pushstring(L, result);
    }

    return 1;
}
//----------------------------------------
//-- Share
//----------------------------------------
extern "C" void showSharing(const char* url, const char* text);
static int ShowSharing(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);

    const char* url = luaL_checkstring(L, 1);
    const char* text = luaL_checkstring(L, 2);

    showSharing(url, text);

    lua_pushnil(L);

    return 1;
}
extern "C" const char* getStartParam();
static int GetStartParam(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);

    const char* result = getStartParam();

    if (result == 0 || strcmp(result, "") == 0) {
        lua_pushstring(L, "");
    } else {
        lua_pushstring(L, result);
    }

    return 1;
}
//----------------------------------------
//-- Promo Codes
//----------------------------------------
typedef void (*GetPromoCodeCallback)(const char* promoCode);
extern "C" void getPromoCode(GetPromoCodeCallback callback);
static PendingCalls getPromoCodeCalls;
static void PortalSDK_GetPromoCodeCallback(const char* promoCode)
{
    AnswerString(getPromoCodeCalls, promoCode);
}
static int GetPromoCode(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    AddCall(getPromoCodeCalls, L, 1);

    getPromoCode((GetPromoCodeCallback)PortalSDK_GetPromoCodeCallback);

    return 0;
}
//----------------------------------------
//-- IAP
//----------------------------------------
typedef void (*OpenPurchaseConfirmModalCallback)(const char* data, const int length);
extern "C" const char* openPurchaseConfirmModal(const int itemId, const bool useRect, const int x, const int y, 
                                                const int width, const int height, OpenPurchaseConfirmModalCallback callback);
static PendingCalls openPurchaseConfirmModalCalls;
static void PortalSDK_OpenPurchaseConfirmModal(const char* data, const int length)
{
    AnswerJson(openPurchaseConfirmModalCalls, data, length);
}
static int OpenPurchaseConfirmModal(lua_State* L)
{
    int type = lua_type(L, 2);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    const int itemId = luaL_checkinteger(L, 1);

    AddCall(openPurchaseConfirmModalCalls, L, 2);

    openPurchaseConfirmModal(itemId, false, 0, 0, 0, 0, (OpenPurchaseConfirmModalCallback)PortalSDK_OpenPurchaseConfirmModal);

    return 0;
}


typedef void (*GetShopItemsCallback)(const char* data, const int length);
extern "C" const char* getShopItems(GetShopItemsCallback callback);
static PendingCalls getShopItemsCalls;
static void PortalSDK_GetShopItemsCallback(const char* data, const int length)
{
    AnswerJson(getShopItemsCalls, data, length);
}
static int GetShopItems(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    AddCall(getShopItemsCalls, L, 1);

    getShopItems((GetShopItemsCallback)PortalSDK_GetShopItemsCallback);

    return 0;
}


typedef void (*GetPurchasedShopItemsCallback)(const char* data, const int length);
extern "C" const char* getPurchasedShopItems(GetPurchasedShopItemsCallback callback);
static PendingCalls getPurchasedShopItemsCalls;
static void PortalSDK_GetPurchasedShopItemsCallback(const char* data, const int length)
{
    AnswerJson(getPurchasedShopItemsCalls, data, length);
}
static int GetPurchasedShopItems(lua_State* L)
{
    int type = lua_type(L, 1);
    if (type != LUA_TFUNCTION)
    {
        luaL_error(L, "PortalSDK callback is invalid. The first argument should be a callback function.");
        return 0;
    }

    DM_LUA_STACK_CHECK(L, 0);

    AddCall(getPurchasedShopItemsCalls, L, 1);

    getPurchasedShopItems((GetPurchasedShopItemsCallback)PortalSDK_GetPurchasedShopItemsCallback);

    return 0;
}
//----------------------------------------
//-- Cloud Saves
//----------------------------------------
extern "C" void setValueSync(const char* key, const char* value);
static int SetValueSync(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);
    const char* key = luaL_checkstring(L, 1);
    const char* value = luaL_checkstring(L, 2);

    setValueSync(key, value);

    lua_pushnil(L);

    return 1;
}
extern "C" const char* getValueSync(const char* key);
static int GetValueSync(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);
    const char* key = luaL_checkstring(L, 1);
    
    const char* result = getValueSync(key);

    if (result == 0 || strcmp(result, "") == 0) {
        lua_pushstring(L, "");
    } else {
        lua_pushstring(L, result);
    }

    return 1;
}
extern "C" void removeValue(const char* key);
static int RemoveValue(lua_State* L)
{
    DM_LUA_STACK_CHECK(L, 1);
    const char* key = luaL_checkstring(L, 1);

    removeValue(key);

    lua_pushnil(L);

    return 1;
}

//
// Functions exposed to Lua
static const luaL_reg Module_methods[] =
{
    {"game_ready", GameReady},
    // obsolete methods
    {"is_ad_running", IsAdRunning},
    {"reload_ad", ReloadAd},
    //
    {"is_ad_enabled", IsAdEnabled},
    {"request_ad", RequestAd},
    {"request_reward_ad", RequestRewardAd},
    {"set_on_ad_start", SetOnAdStart},
    {"set_on_ad_end", SetOnAdEnd},
    {"clear_on_ad_start", ClearOnAdStart},
    {"clear_on_ad_end", ClearOnAdEnd},
    //
    {"get_version", GetVersion},
    {"get_config", GetConfig},
    {"get_profile", GetProfile},
    {"get_shop_items", GetShopItems},
    {"get_purchased_shop_items", GetPurchasedShopItems},
    {"open_purchase_confirm_modal", OpenPurchaseConfirmModal},
    {"get_locale", GetLocale},
    {"show_sharing", ShowSharing},
    {"get_start_param", GetStartParam},
    {"get_promo_code", GetPromoCode},
    {"set_value_sync", SetValueSync},
    {"get_value_sync", GetValueSync},
    {"remove_value", RemoveValue},
    //
    {"get_balance", GetBalance},
    {"get_balance_coins", GetBalanceCoins},
    {0, 0}
};

//
// Extension
static void LuaInit(lua_State* L)
{
    int top = lua_gettop(L);

    // Register lua names
    luaL_register(L, MODULE_NAME, Module_methods);

    lua_pop(L, 1);
    assert(top == lua_gettop(L));
}

static dmExtension::Result AppInitializeExtension(dmExtension::AppParams* params)
{
    return dmExtension::RESULT_OK;
}

static dmExtension::Result InitializeExtension(dmExtension::Params* params)
{
    // Init Lua
    LuaInit(params->m_L);
    printf("Registered %s Extension\n", MODULE_NAME);
    return dmExtension::RESULT_OK;
}

static dmExtension::Result AppFinalizeExtension(dmExtension::AppParams* params)
{
    return dmExtension::RESULT_OK;
}

static dmExtension::Result FinalizeExtension(dmExtension::Params* params)
{
    return dmExtension::RESULT_OK;
}

#else

static dmExtension::Result AppInitializeExtension(dmExtension::AppParams* params)
{
    dmLogWarning("Registered %s (null) Extension\n", MODULE_NAME);
    return dmExtension::RESULT_OK;
}

static dmExtension::Result InitializeExtension(dmExtension::Params* params)
{
    return dmExtension::RESULT_OK;
}

static dmExtension::Result AppFinalizeExtension(dmExtension::AppParams* params)
{
    return dmExtension::RESULT_OK;
}

static dmExtension::Result FinalizeExtension(dmExtension::Params* params)
{
    return dmExtension::RESULT_OK;
}

#endif

DM_DECLARE_EXTENSION(EXTENSION_NAME, LIB_NAME, AppInitializeExtension, AppFinalizeExtension, InitializeExtension, 0, 0, FinalizeExtension)
