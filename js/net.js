// Geneticer オンライン接続（公開MQTTブローカー経由の試作）
// 権威サーバーではないためチート対策はない。?room= でグループを分ける。
(function (root) {
  'use strict';
  var C = root.GEN_CONFIG;

  function connect(opts) {
    var base = 'geneticer/v1/' + opts.room + '/' + opts.seed;
    var stateTopic = base + '/state/' + opts.id;
    var eventTopic = base + '/event/' + opts.id;
    var client = null;
    var brokerIndex = 0;
    var closed = false;
    var connectTimer = null;
    var generation = 0; // error/close の二重発火でフォールバックを飛ばさないための世代番号

    function setStatus(s) { if (opts.onStatus) opts.onStatus(s); }

    function tryConnect() {
      if (closed) return;
      if (typeof root.mqtt === 'undefined') {
        setStatus('offline');
        return;
      }
      var gen = ++generation;
      var url = C.brokers[brokerIndex % C.brokers.length];
      setStatus('connecting');
      try {
        client = root.mqtt.connect(url, {
          clientId: 'geneticer-' + opts.id + '-' + Math.random().toString(16).slice(2, 8),
          connectTimeout: 6000,
          reconnectPeriod: 0,
          clean: true
        });
      } catch (e) {
        nextBroker(gen);
        return;
      }
      connectTimer = setTimeout(function () {
        if (client && !client.connected) nextBroker(gen);
      }, 7000);

      client.on('connect', function () {
        clearTimeout(connectTimer);
        setStatus('online');
        client.subscribe(base + '/state/+', { qos: 0 });
        client.subscribe(eventTopic, { qos: 0 });
        client.subscribe(base + '/event/all', { qos: 0 });
      });
      client.on('message', function (topic, payload) {
        var data;
        try { data = JSON.parse(payload.toString()); } catch (e) { return; }
        if (!data || typeof data !== 'object') return;
        if (topic.indexOf(base + '/state/') === 0) {
          var senderId = topic.slice((base + '/state/').length);
          if (senderId !== opts.id && opts.onState) opts.onState(senderId, data);
        } else if (topic === eventTopic || topic === base + '/event/all') {
          if (data.from !== opts.id && opts.onEvent) opts.onEvent(data);
        }
      });
      client.on('error', function () { nextBroker(gen); });
      client.on('close', function () { if (!closed) nextBroker(gen); });
    }

    function nextBroker(gen) {
      if (gen !== generation) return; // 既に次のブローカーへ進んでいる
      generation++;
      clearTimeout(connectTimer);
      if (client) { try { client.end(true); } catch (e) { /* ignore */ } client = null; }
      brokerIndex++;
      if (brokerIndex < C.brokers.length) {
        tryConnect();
      } else {
        setStatus('offline');
        // 30秒後に再試行
        setTimeout(function () { brokerIndex = 0; tryConnect(); }, 30000);
      }
    }

    tryConnect();

    return {
      publishState: function (state) {
        if (client && client.connected) {
          client.publish(stateTopic, JSON.stringify(state), { qos: 0, retain: false });
        }
      },
      sendEvent: function (targetId, event) {
        if (client && client.connected) {
          event.from = opts.id;
          client.publish(base + '/event/' + targetId, JSON.stringify(event), { qos: 0, retain: false });
        }
      },
      isOnline: function () { return !!(client && client.connected); },
      disconnect: function () {
        closed = true;
        clearTimeout(connectTimer);
        if (client) { try { client.end(true); } catch (e) { /* ignore */ } }
      }
    };
  }

  root.GEN_NET = { connect: connect };
})(typeof window !== 'undefined' ? window : globalThis);
