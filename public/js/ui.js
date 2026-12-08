// HUD: stats panel, vitals, breeding choices, death notice.
const STAT_LABELS = {
  accel: '加速度(旋回)',
  speed: '最高速度',
  charge: '突進攻撃力',
  bleed: '出血攻撃力',
  hp: '体力',
  digest: '消化速度',
  stomach: '胃袋容量',
};
const HORN_LABELS = { none: 'ツノなし', deer: 'シカのツノ', cow: 'ウシのツノ', rhino: 'サイのツノ' };

export class HUD {
  constructor() {
    this.statList = document.getElementById('statList');
    this.hpFill = document.getElementById('hpFill');
    this.hpText = document.getElementById('hpText');
    this.stFill = document.getElementById('stFill');
    this.stText = document.getElementById('stText');
    this.genTag = document.getElementById('genTag');
    this.scoreTag = document.getElementById('scoreTag');
    this.onlineTag = document.getElementById('onlineTag');
    this.breedEl = document.getElementById('breed');
    this.breedCard = this.breedEl.querySelector('.card');
    this.deadEl = document.getElementById('dead');
    this.deadStats = document.getElementById('deadStats');
    this.eyeVal = document.getElementById('eyeVal');
    this.you = null;
  }

  setSelf(you) {
    this.you = you;
    this.statList.innerHTML = Object.keys(STAT_LABELS).map((k) => {
      const v = you.stats[k];
      return `<div class="stat"><span>${STAT_LABELS[k]}</span><div class="track"><i style="width:${v * 10}%"></i></div><b>${v}</b></div>`;
    }).join('') + `<div class="stat horns"><span>ツノ</span><b>${HORN_LABELS[you.stats.horns] || '—'}</b></div>`;
    this.genTag.textContent = `第${you.generation}世代`;
    this.scoreTag.textContent = `SCORE ${you.score}`;
  }

  update(me, online) {
    if (me) {
      const hp = Math.max(0, me.hp);
      this.hpFill.style.width = `${Math.max(0, Math.min(100, (hp / Math.max(1, me.maxHp)) * 100))}%`;
      this.hpText.textContent = `${Math.round(hp)}/${Math.round(me.maxHp)}`;
      const cap = Math.max(0.1, me.cap || 1);
      this.stFill.style.width = `${Math.max(0, Math.min(100, ((me.stomach || 0) / cap) * 100))}%`;
      this.stText.textContent = `${Math.round(me.stomach || 0)}/${Math.round(cap)}`;
      if (this.you) this.scoreTag.textContent = `SCORE ${me.score ?? this.you.score}`;
    }
    if (online != null) this.onlineTag.textContent = `${online}人`;
  }

  setEyeValue(v) {
    this.eyeVal.textContent = v.toFixed(2);
  }

  showBreed(options, onPick) {
    this.breedCard.innerHTML = '<h2>繁殖 — 進化を選べ</h2><p class="lead">何かを得れば、何かを失う。</p><div id="choices"></div>';
    const wrap = this.breedCard.querySelector('#choices');
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.className = 'choice';
      const up = opt.up
        ? `<span class="up">${STAT_LABELS[opt.up.k]} +${opt.up.d}</span>`
        : `<span class="horns">ツノ: ${HORN_LABELS[opt.horns]}</span>`;
      const down = opt.down ? `<span class="down">${STAT_LABELS[opt.down.k]} −${opt.down.d}</span>` : '';
      btn.innerHTML = up + down;
      btn.addEventListener('click', () => {
        onPick(opt.id);
        this.hideBreed();
      });
      wrap.appendChild(btn);
    }
    this.breedEl.classList.remove('hidden');
  }

  hideBreed() {
    this.breedEl.classList.add('hidden');
  }

  showDead(score, gen) {
    this.deadStats.textContent = `SCORE ${score} / 第${gen}世代`;
    this.deadEl.classList.remove('hidden');
  }

  hideDead() {
    this.deadEl.classList.add('hidden');
  }
}
