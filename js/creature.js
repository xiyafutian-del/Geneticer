// Geneticer 生き物の3Dポリゴンモデル（プリミティブ組み立て・強化が見た目に反映される）
// モデルの前方 = +X 方向。
(function (root) {
  'use strict';
  var L = root.GEN_LOGIC;

  function buildCreature(THREE, upgrades, baseColor) {
    upgrades = upgrades || {};
    function st(id) { return L.stacksOf(upgrades, id); }
    var group = new THREE.Group();
    var mat = function (color, opts) {
      return new THREE.MeshLambertMaterial(Object.assign({ color: color, flatShading: true }, opts || {}));
    };
    var bodyColor = st('poison') > 0 ? 0x7a4fa3 : baseColor;
    if (st('fur') > 0) bodyColor = 0xb08968;
    var bodyMat = mat(bodyColor);
    var darkMat = mat(0x333333);
    var whiteMat = mat(0xffffff);

    // 胴体
    var bodyGeo = new THREE.SphereGeometry(0.62, 7, 5);
    var body = new THREE.Mesh(bodyGeo, bodyMat);
    body.scale.set(1.35, 0.95 + st('thickSkin') * 0.12, 0.9 + st('thickSkin') * 0.14);
    body.position.y = 0.85;
    group.add(body);

    // 毛皮: 一回り大きい半透明シェル
    if (st('fur') > 0) {
      var fur = new THREE.Mesh(bodyGeo, mat(0xd6b48c, { transparent: true, opacity: 0.55 }));
      fur.scale.copy(body.scale).multiplyScalar(1.22);
      fur.position.copy(body.position);
      group.add(fur);
    }
    // 硬い鱗: 背中の板
    if (st('scales') > 0) {
      var scaleMat = mat(0x5f7a5a);
      for (var i = 0; i < 3 + st('scales'); i++) {
        var plate = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.55, 4), scaleMat);
        plate.position.set(0.55 - i * 0.34, 1.45, 0);
        plate.rotation.z = -0.4;
        plate.scale.z = 0.45;
        group.add(plate);
      }
    }
    // 毒嚢
    if (st('poison') > 0) {
      [-1, 1].forEach(function (side) {
        var sac = new THREE.Mesh(new THREE.SphereGeometry(0.2 + st('poison') * 0.05, 6, 5), mat(0xa3e635));
        sac.position.set(0.35, 1.05, side * 0.55);
        group.add(sac);
      });
    }
    // 発汗器官: 青い粒
    if (st('sweat') > 0) {
      [-1, 1].forEach(function (side) {
        for (var j = 0; j < 3; j++) {
          var drop = new THREE.Mesh(new THREE.SphereGeometry(0.09, 5, 4), mat(0x38bdf8));
          drop.position.set(0.3 - j * 0.35, 0.95, side * 0.62);
          group.add(drop);
        }
      });
    }
    // フェロモン: 周りを漂うピンクの粒（animateで回る）
    var pheromones = [];
    if (st('pheromone') > 0) {
      for (var k = 0; k < 4; k++) {
        var p = new THREE.Mesh(new THREE.SphereGeometry(0.09, 5, 4),
          mat(0xf472b6, { transparent: true, opacity: 0.8 }));
        group.add(p);
        pheromones.push(p);
      }
    }

    // 頭
    var head = new THREE.Group();
    head.position.set(0.95, 1.15, 0);
    group.add(head);
    var skull = new THREE.Mesh(new THREE.SphereGeometry(0.42, 7, 5), bodyMat);
    skull.scale.set(1.1, 0.95, 0.9);
    head.add(skull);
    var snout = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.55, 6), bodyMat);
    snout.rotation.z = -Math.PI / 2;
    snout.position.set(0.5, -0.08, 0);
    head.add(snout);
    // 鼻
    var noseSize = 0.1 + st('nose') * 0.07;
    var nose = new THREE.Mesh(new THREE.SphereGeometry(noseSize, 6, 5), mat(0x222222));
    nose.position.set(0.78, -0.02, 0);
    head.add(nose);
    // 牙
    if (st('fangs') > 0) {
      [-1, 1].forEach(function (side) {
        var fang = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.3 + st('fangs') * 0.14, 5), whiteMat);
        fang.rotation.x = Math.PI;
        fang.position.set(0.62, -0.32, side * 0.16);
        head.add(fang);
      });
    }
    // 耳
    [-1, 1].forEach(function (side) {
      var earLen = 0.32 + st('ears') * 0.2;
      var ear = new THREE.Mesh(new THREE.ConeGeometry(0.14, earLen, 5), bodyMat);
      ear.position.set(-0.12, 0.42 + earLen * 0.3, side * 0.26);
      ear.rotation.x = side * 0.35;
      head.add(ear);
    });
    // ツノ
    if (st('straightHorn') > 0) {
      var sh = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.6 + st('straightHorn') * 0.3, 6), mat(0xe8e0cc));
      sh.rotation.z = -Math.PI / 2 + 0.25;
      sh.position.set(0.55, 0.35, 0);
      head.add(sh);
    }
    if (st('curvedHorn') > 0) {
      [-1, 1].forEach(function (side) {
        var ch = new THREE.Mesh(
          new THREE.TorusGeometry(0.3 + st('curvedHorn') * 0.07, 0.08, 5, 8, Math.PI * 1.1),
          mat(0xe8e0cc));
        ch.position.set(-0.05, 0.3, side * 0.42);
        ch.rotation.y = Math.PI / 2;
        ch.rotation.z = side > 0 ? 0.4 : Math.PI - 0.4;
        head.add(ch);
      });
    }
    if (st('wideHorn') > 0) {
      var wh = new THREE.Mesh(new THREE.ConeGeometry(0.55 + st('wideHorn') * 0.15, 0.5, 6), mat(0xd9c9a3));
      wh.rotation.z = -Math.PI / 2;
      wh.scale.z = 1.5;
      wh.position.set(0.45, 0.42, 0);
      head.add(wh);
    }
    // 目（位置は setEyePlacement で左右対称に動く）
    var eyes = [];
    [-1, 1].forEach(function (side) {
      var eyeGroup = new THREE.Group();
      var white = new THREE.Mesh(new THREE.SphereGeometry(0.13 + st('eyes') * 0.035, 6, 5), whiteMat);
      var pupil = new THREE.Mesh(new THREE.SphereGeometry(0.065, 5, 4), darkMat);
      pupil.position.x = 0.1;
      eyeGroup.add(white); eyeGroup.add(pupil);
      eyeGroup.userData.side = side;
      head.add(eyeGroup);
      eyes.push(eyeGroup);
    });
    function setEyePlacement(spreadDeg, offset) {
      // spreadDeg: 正面からの開き角 / offset: 頭の中心からの距離（0..1）
      var a = (spreadDeg * Math.PI) / 180;
      eyes.forEach(function (eye) {
        var side = eye.userData.side;
        var r = 0.34 + offset * 0.22;
        eye.position.set(Math.cos(a) * r + 0.08, 0.16, side * Math.sin(a) * r);
        eye.rotation.y = -side * a;
      });
    }
    setEyePlacement(28, 0.5);

    // 脚（蹄つき）
    var legs = [];
    [[0.5, 0.34], [0.5, -0.34], [-0.5, 0.34], [-0.5, -0.34]].forEach(function (pos, i) {
      var hip = new THREE.Group();
      hip.position.set(pos[0], 0.62, pos[1]);
      var legLen = 0.6 + st('legs') * 0.09;
      var leg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, legLen, 5), bodyMat);
      leg.position.y = -legLen / 2;
      hip.add(leg);
      if (st('hooves') > 0) {
        var hoof = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.2), darkMat);
        hoof.position.set(0.04, -legLen, 0);
        hip.add(hoof);
      }
      hip.userData.phase = (i === 0 || i === 3) ? 0 : Math.PI;
      group.add(hip);
      legs.push(hip);
    });

    // しっぽ
    var tailLen = 0.55 + st('tail') * 0.3;
    var tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, tailLen, 5), bodyMat);
    tail.rotation.z = Math.PI / 2 + 0.5;
    tail.position.set(-0.85 - tailLen * 0.3, 1.0, 0);
    group.add(tail);

    var walkPhase = Math.random() * Math.PI * 2;
    function animate(dt, speedNorm, time) {
      walkPhase += dt * (2 + speedNorm * 9);
      legs.forEach(function (hip) {
        hip.rotation.z = Math.sin(walkPhase + hip.userData.phase) * 0.55 * Math.min(1, speedNorm + 0.05);
      });
      tail.rotation.y = Math.sin(time * 3 + walkPhase * 0.2) * 0.35;
      body.position.y = 0.85 + Math.abs(Math.sin(walkPhase)) * 0.06 * Math.min(1, speedNorm);
      pheromones.forEach(function (p, i) {
        var a = time * 1.6 + i * (Math.PI / 2);
        p.position.set(Math.cos(a) * 1.1, 1.1 + Math.sin(time * 2 + i) * 0.25, Math.sin(a) * 1.1);
      });
    }

    return { group: group, head: head, eyes: eyes, setEyePlacement: setEyePlacement, animate: animate };
  }

  root.GEN_CREATURE = { buildCreature: buildCreature };
})(typeof window !== 'undefined' ? window : globalThis);
