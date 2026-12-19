var LIB = {
  
  $PortalSDK: {
      _onAdStartCallback: null,
      _onAdEndCallback: null,

      // Every call that takes a callback is answered once, in call order per method, a failed one
      // too: main.cpp keeps a queue of the Lua callbacks waiting per method and answers the
      // oldest, so a call never takes another's answer and none waits forever. start() calls the
      // SDK at once, so the request leaves now; only the answers wait their turn.
      _chains: {},
      _answerInOrder: function(method, start, answer) {
        var result = new Promise(function(resolve) { resolve(start()); });
        var previous = PortalSDK._chains[method] || Promise.resolve();
        var answered = previous.then(function() {
          return result.then(
            function(value) { answer(value, true); },
            function(error) {
              console.warn('[PortalSDK] ' + method + ' failed', error);
              answer(null, false);
            });
        });
        // An answer that throws must not stop the answers after it.
        PortalSDK._chains[method] = answered.catch(function() {});
      },
      // Calls a (data, length) callback with a UTF-8 copy of str, or (0, 0) for none: nil in Lua.
      _answerJson: function(cb, str) {
        if (str === null || str === undefined) {
          {{{ makeDynCall("vii", "cb") }}}(0, 0);
          return;
        }
        var bufferSize = lengthBytesUTF8(str) + 1;
        var buffer = _malloc(bufferSize);
        stringToUTF8(str, buffer, bufferSize);
        {{{ makeDynCall("vii", "cb") }}}(buffer, bufferSize - 1);
      }
  },

  //----------------------------------------
  //-- Startup Events
  //----------------------------------------
  
  gameReady: function() {
    return window.CryptoSteamSDK.gameReady();
  },

  //----------------------------------------
  //-- Advertisement
  //----------------------------------------
  
  isAdEnabled: function(cb) {
    PortalSDK._answerInOrder('isAdEnabled', function() { return window.CryptoSteamSDK.isAdEnabled(); },
      function(response) { {{{ makeDynCall("vi", "cb") }}}(response === true); });
  },
  isAdRunning: function() {
    console.log('[PortalSDK] isAdRunning obsolete');
    return false;
  },
  reloadAd: function() {
    console.log('[PortalSDK] reloadAd obsolete');
  },
  requestAd: function(cb, placementId) {
    var options = {};
    var placement = placementId ? UTF8ToString(placementId) : "";
    if (placement) {
        options.placementId = placement;
    }
    PortalSDK._answerInOrder('requestAd', function() { return window.CryptoSteamSDK.requestAd(options); },
      function(response) { {{{ makeDynCall("vi", "cb") }}}(response === true); });
  },
  requestRewardAd: function(cb, placementId) {
    var options = {};
    var placement = placementId ? UTF8ToString(placementId) : "";
    if (placement) {
        options.placementId = placement;
    }
    PortalSDK._answerInOrder('requestRewardAd', function() { return window.CryptoSteamSDK.requestRewardAd(options); },
      function(response) { {{{ makeDynCall("vi", "cb") }}}(response === true); });
  },

  //----------------------------------------
  //-- SDK Information
  //----------------------------------------
  
  getVersion: function() {
    var str = window.CryptoSteamSDK.getVersion();

    var bufferSize = lengthBytesUTF8(str) + 1;
    var buffer = _malloc(bufferSize);
    stringToUTF8(str, buffer, bufferSize);
    return buffer;
  },
   
  //----------------------------------------
  //-- Per-App Information
  //----------------------------------------
  
  getConfig: function(cb) {
    PortalSDK._answerInOrder('getConfig', function() { return window.CryptoSteamSDK.getConfig(); },
      function(response, ok) { PortalSDK._answerJson(cb, ok ? JSON.stringify(response) : null); });
  },

  //----------------------------------------
  //-- User
  //----------------------------------------
  
  getProfile: function(cb) {
    PortalSDK._answerInOrder('getProfile', function() { return window.CryptoSteamSDK.getProfile(); },
      function(response, ok) { PortalSDK._answerJson(cb, ok ? JSON.stringify(response) : null); });
  },

  getBalance: function(cb) {
    PortalSDK._answerInOrder('getBalance', function() { return window.CryptoSteamSDK.getBalance(); },
      function(response, ok) { PortalSDK._answerJson(cb, ok ? String(response.balance_gems) : null); });
  },

  getBalanceCoins: function(cb) {
    PortalSDK._answerInOrder('getBalanceCoins', function() { return window.CryptoSteamSDK.getBalance(); },
      function(response, ok) { PortalSDK._answerJson(cb, ok ? String(response.balance_coins) : null); });
  },

  getLocale: function() {  
    var str = window.CryptoSteamSDK.getLocale();
    var bufferSize = lengthBytesUTF8(str) + 1;
    var buffer = _malloc(bufferSize);
    stringToUTF8(str, buffer, bufferSize);
    return buffer
  },

  //----------------------------------------
  //-- Share
  //----------------------------------------
    
  showSharing: function(url, text) {
      window.CryptoSteamSDK.showSharing(UTF8ToString(url), UTF8ToString(text))
  },
 
  getStartParam: function() {  
    var str = window.PortalEmuSDK.getStartParam();
    var bufferSize = lengthBytesUTF8(str) + 1;
    var buffer = _malloc(bufferSize);
    stringToUTF8(str, buffer, bufferSize);
    return buffer
  },
  
  //----------------------------------------
  //-- Promo Codes
  //----------------------------------------
  
  getPromoCode: function(cb) {
    PortalSDK._answerInOrder('getPromoCode', function() { return window.CryptoSteamSDK.getPromoCode(); },
      function(response, ok) {
        var str = ok && response ? response : "";
        var bufferSize = lengthBytesUTF8(str) + 1;
        var buffer = _malloc(bufferSize);
        stringToUTF8(str, buffer, bufferSize);
        {{{ makeDynCall("vi", "cb") }}}(buffer);
      });
  },

  //----------------------------------------
  //-- IAP
  //----------------------------------------
  
  openPurchaseConfirmModal: function(itemId, useRect, x, y, width, height, cb) {
    var rect = useRect ? { x: x, y: y, width: width, height: height } : null;
    PortalSDK._answerInOrder('openPurchaseConfirmModal', function() {
      return window.CryptoSteamSDK.getShopItems().then(function(items) {
        var item = items.find(function(candidate) { return candidate.id === itemId; });
        if (!item) return '{ "status": "item not found" }';
        return window.CryptoSteamSDK.openPurchaseConfirmModal(item, rect).then(function(response) {
          try {
            return JSON.stringify(response);
          } catch (ex) {
            return '{ "status": "error" }';
          }
        });
      });
    }, function(response, ok) {
      PortalSDK._answerJson(cb, ok ? response : '{ "status": "error" }');
    });
  },

  getShopItems: function(cb) {
    PortalSDK._answerInOrder('getShopItems', function() { return window.CryptoSteamSDK.getShopItems(); },
      function(response, ok) {
        PortalSDK._answerJson(cb, ok ? '{ "items": ' + JSON.stringify(response) + '}' : null);
      });
  },

  getPurchasedShopItems: function(cb) {
    PortalSDK._answerInOrder('getPurchasedShopItems',
      function() { return window.CryptoSteamSDK.getPurchasedShopItems(); },
      function(response, ok) { PortalSDK._answerJson(cb, ok ? JSON.stringify(response) : null); });
  },

  //----------------------------------------
  //-- Cloud Saves
  //----------------------------------------
  
  setValueSync: function(key, value) {
    window.PortalEmuSDK.setValueSync(UTF8ToString(key), UTF8ToString(value))
  },
  
  getValueSync: function(key) {
      var str = window.PortalEmuSDK.getValueSync(UTF8ToString(key))
      
      if(!str) {
        str = "";
      }
      
      var bufferSize = lengthBytesUTF8(str) + 1;
      var buffer = _malloc(bufferSize);
      stringToUTF8(str, buffer, bufferSize);
      
      return buffer;
  },
  
  removeValue: function(key) {
    window.PortalEmuSDK.removeValueSync(UTF8ToString(key));
  },
    
  setValue: function(key, value) {
    window.CryptoSteamSDK.setValue(UTF8ToString(key), UTF8ToString(value))
  },

  getValue: function(key, cb) {
    window.CryptoSteamSDK.getValue(UTF8ToString(key)).then(response => {
        var str = response;
                  
        var bufferSize = lengthBytesUTF8(str) + 1;
        var buffer = _malloc(bufferSize);
        stringToUTF8(str, buffer, bufferSize);
        
        dynCall_vi(cb, buffer);
    }).catch(response => {
        var str = "";
                  
        var bufferSize = lengthBytesUTF8(str) + 1;
        var buffer = _malloc(bufferSize);
        stringToUTF8(str, buffer, bufferSize);
        
        dynCall_vi(cb, buffer);
    });
  },

 
  //----------------------------------------
  //-- Ad Callbacks
  //----------------------------------------

  setOnAdStart: function(cb) {

    PortalSDK._onAdStartCallback = cb;
    console.log('[PortalSDK] setOnAdStart');

    window.CryptoSteamSDK.onAdStart = function() {
        // dynCall_vi(cb, response);
        {{{ makeDynCall("vi", "PortalSDK._onAdStartCallback")}}}(true);
    };
  },
  setOnAdEnd: function(cb) {

    PortalSDK._onAdEndCallback = cb;
    console.log('[PortalSDK] setOnAdEnd');

    window.CryptoSteamSDK.onAdEnd = function(success) {
        // dynCall_vi(cb, response);
        {{{ makeDynCall("vi", "PortalSDK._onAdEndCallback")}}}(success);
    };
  },
  clearOnAdStart: function() {
    PortalSDK._onAdStartCallback = null;
    console.log('[PortalSDK] clearOnAdStart');
    window.CryptoSteamSDK.onAdStart = null;
  },
  clearOnAdEnd: function() {
    PortalSDK._onAdEndCallback = null;
    console.log('[PortalSDK] clearOnAdEnd');
    window.CryptoSteamSDK.onAdEnd = null;
  },
 
 
}

autoAddDeps(LIB, '$PortalSDK');
addToLibrary(LIB);
