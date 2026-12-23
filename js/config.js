// Geneticer 設定 — バランス定数はここに集約する（将来の自動バランス調整用）
// 能力値 = constant × 1.2^(能力レベル)。初期レベルは全て5、最低1。
(function (root) {
  'use strict';
  var CONFIG = {
    // 能力値の定数（statValue = constant * 1.2^level）
    statConstants: {
      accel: 1.35,       // 加速度（旋回速度 rad/s）※2026-12-23調整: 0.9→1.35（+50%）
      maxSpeed: 4.4,     // 最高速度 (unit/s) ※2026-12-23調整: 2.2→4.4（基礎速度2倍）
      charge: 3.0,       // 突進力（ダメージ）
      bleed: 0.8,        // 出血攻撃力（継続ダメージ/s）
      hp: 22,            // 体力
      digestion: 2.2,    // 消化速度（エネルギー/s）
      stomach: 26,       // 胃袋容量（食料ゲージ最大）
      stamina: 3.6,      // スタミナ最大 ※2026-12-23調整: 18→3.6（1/5）
      metabolism: 0.4,   // 代謝（高いほど燃費が良い: 消費 = metabolismCostBase / value）
      breeding: 0.4,     // 繁殖（高いほど安い: コスト = breedingCostBase / value）
      heatRes: 0.4,      // 暑さ耐性（被ダメージ倍率 = 1/value）
      coldRes: 0.4,      // 寒さ耐性
      mudRes: 0.4,       // 泥耐性（減速の緩和）
      poisonRes: 0.4,    // 毒耐性
      smell: 4.0,        // 嗅覚（軌跡が見える半径）
      hearing: 6.0,      // 聴覚（音の円環が見える半径）
      stealth: 0.4       // 隠密度（相手の嗅覚・聴覚を割る）
    },
    baseLevel: 5,
    minLevel: 1,
    levelGrowth: 1.2,
    maxStacks: 3,

    // 代謝・繁殖の解釈（README参照）: レベルが高いほど有利。
    // 逆にしたい場合はここを書き換える。
    metabolismCostBase: 0.22,  // 移動時の食料消費/s = これ / 代謝値（ダッシュ時×2.4）
    breedingCostBase: 15,      // 繁殖に必要な経験値 = これ / 繁殖値

    // サバイバル
    waterMax: 100,
    waterDrainPerSec: 0.55,    // 時間経過の水分消費
    foodGainPerEnergy: 1.4,    // エネルギー1で食料ゲージが増える量
    waterGainPerEnergy: 0.18,  // 食事で水分が少し回復
    drinkRate: 22,             // 飲水速度（水分/s）
    starveHpDrain: 1.1,        // 食料0のときの体力減少/s
    thirstStaminaDrain: 0.45,  // 水分0のときのスタミナ減少/s（スタミナ1/5に合わせて減）
    staminaRegen: 2.2, // スタミナ回復/s（満タンまで約4秒）
    dashStaminaDrain: 6, // 突進のスタミナ消費/s（満タンで約1.5秒突進できる）
    dashSpeedMul: 2.6, // 突進速度 = 最高速度×これ（2026-12-23調整: 1.75→2.6）
    grassEnergyMin: 10,
    grassEnergyMax: 22,
    grassCount: 300,   // マップ面積4倍に対し2倍（密度は半分）
    xpPerEnergy: 0.4,          // 食べたエネルギーあたりの繁殖経験値
    xpPerKill: 12,

    // 環境ダメージ（耐性で割る）
    heatDamage: 0.35,          // 平原・浜辺の暑さ/s（日中）
    coldDamage: 0.55,          // 山の寒さ/s
    mudSlowMul: 0.45,          // 泥での速度倍率（泥耐性で緩和）

    // マップ・モブ
    mapTiles: 192,     // 2026-12-23調整: 96→192（縦横2倍・面積4倍、192×192タイル）
    tileSize: 2,
    mobCount: 45,      // マップ拡大に合わせて1.5倍
    defaultSeed: 'geneticer-island-1',
    defaultRoom: 'lobby',

    // オンライン（公開MQTTブローカーを使う試作。権威サーバーではない）
    brokers: [
      'wss://broker.emqx.io:8084/mqtt',
      'wss://test.mosquitto.org:8081/mqtt'
    ],
    netPublishHz: 9
  };
  root.GEN_CONFIG = CONFIG;
  if (typeof module !== 'undefined' && module.exports) module.exports = CONFIG;
})(typeof window !== 'undefined' ? window : globalThis);
