// Small-multiple line charts over trip time, with a shared crosshair.
// One measure per chart (one y-axis each); colours come from CSS roles.

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
};

// Average into at most `max` buckets so long drives stay light.
export function downsample(points, max = 360) {
  if (points.length <= max) return points;
  const size = points.length / max;
  const out = [];
  for (let i = 0; i < max; i++) {
    const slice = points.slice(Math.floor(i * size), Math.floor((i + 1) * size));
    if (!slice.length) continue;
    out.push([slice[Math.floor(slice.length / 2)][0], slice.reduce((a, p) => a + p[1], 0) / slice.length]);
  }
  return out;
}

function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const step0 = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

const timeLabel = (ms) => {
  const m = Math.floor(ms / 60000);
  return `${m}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
};

// group: a shared object so hovering one chart moves the crosshair on all.
export function createChartGroup() {
  const charts = [];
  return {
    charts,
    show(t) { for (const c of charts) c.showAt(t); },
    hide() { for (const c of charts) c.hide(); },
  };
}

export function lineChart({ title, unit, series, group, digits = 0, height = 170 }) {
  const wrap = document.createElement('figure');
  wrap.className = 'chart';
  const cap = document.createElement('figcaption');
  const h = document.createElement('span');
  h.className = 'chart-title';
  h.textContent = title;
  cap.appendChild(h);
  if (unit) {
    const u = document.createElement('span');
    u.className = 'chart-unit';
    u.textContent = unit;
    cap.appendChild(u);
  }
  wrap.appendChild(cap);

  const data = series.map((s) => ({ ...s, points: downsample(s.points.filter((p) => p[1] != null && Number.isFinite(p[1]))) })).filter((s) => s.points.length > 1);
  if (!data.length) return null;

  if (data.length > 1) {
    const legend = document.createElement('div');
    legend.className = 'legend';
    for (const s of data) {
      const item = document.createElement('span');
      const key = document.createElement('i');
      key.style.background = `var(${s.color})`;
      item.append(key, document.createTextNode(s.name));
      legend.appendChild(item);
    }
    wrap.appendChild(legend);
  }

  // Drawn near phone width so 11px labels stay readable; it scales up on bigger screens.
  const W = 380; const H = height;
  const pad = { l: 40, r: 8, t: 10, b: 22 };
  const allT = data.flatMap((s) => s.points.map((p) => p[0]));
  const allV = data.flatMap((s) => s.points.map((p) => p[1]));
  const t0 = Math.min(...allT); const t1 = Math.max(...allT);
  const ticks = niceTicks(Math.min(...allV), Math.max(...allV));
  const v0 = ticks[0]; const v1 = ticks.at(-1);
  const x = (t) => pad.l + ((t - t0) / (t1 - t0 || 1)) * (W - pad.l - pad.r);
  const y = (v) => H - pad.b - ((v - v0) / (v1 - v0 || 1)) * (H - pad.t - pad.b);

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title} over the drive` });
  for (const v of ticks) {
    el('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: 'grid' }, svg);
    const label = el('text', { x: pad.l - 8, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, svg);
    label.textContent = Number(v.toFixed(digits > 0 ? 1 : 0)).toLocaleString();
  }
  const timeTicks = niceTicks(t0 / 60000, t1 / 60000, 4).map((m) => m * 60000).filter((t) => t >= t0 && t <= t1);
  for (const t of timeTicks) {
    const label = el('text', { x: x(t), y: H - 6, class: 'axis', 'text-anchor': 'middle' }, svg);
    label.textContent = timeLabel(t);
  }
  for (const s of data) {
    const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
    el('path', { d, class: 'series', style: `stroke: var(${s.color})` }, svg);
  }

  const cross = el('line', { y1: pad.t, y2: H - pad.b, class: 'crosshair', visibility: 'hidden' }, svg);
  const dots = data.map((s) => el('circle', { r: 4, class: 'dot', style: `fill: var(${s.color})`, visibility: 'hidden' }, svg));
  const hit = el('rect', { x: pad.l, y: 0, width: W - pad.l - pad.r, height: H, fill: 'transparent' }, svg);
  wrap.appendChild(svg);

  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.hidden = true;
  wrap.appendChild(tip);

  const nearest = (pts, t) => {
    let lo = 0; let hi = pts.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] < t) lo = mid; else hi = mid; }
    return Math.abs(pts[lo][0] - t) < Math.abs(pts[hi][0] - t) ? pts[lo] : pts[hi];
  };

  const chart = {
    showAt(t) {
      if (t < t0 || t > t1) { this.hide(); return; }
      const px = x(t);
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      tip.replaceChildren();
      const time = document.createElement('div');
      time.className = 'tip-time';
      time.textContent = timeLabel(t);
      tip.appendChild(time);
      data.forEach((s, i) => {
        const p = nearest(s.points, t);
        dots[i].setAttribute('cx', x(p[0])); dots[i].setAttribute('cy', y(p[1])); dots[i].setAttribute('visibility', 'visible');
        const row = document.createElement('div');
        const key = document.createElement('i');
        key.style.background = `var(${s.color})`;
        const val = document.createElement('b');
        val.textContent = `${p[1].toFixed(digits)}${unit ? ` ${unit}` : ''}`;
        const name = document.createElement('span');
        name.textContent = s.name;
        row.append(key, val, name);
        tip.appendChild(row);
      });
      tip.hidden = false;
      const left = (px / W) * 100;
      tip.style.left = left > 60 ? '' : `calc(${left}% + 12px)`;
      tip.style.right = left > 60 ? `calc(${100 - left}% + 12px)` : '';
    },
    hide() {
      cross.setAttribute('visibility', 'hidden');
      dots.forEach((d) => d.setAttribute('visibility', 'hidden'));
      tip.hidden = true;
    },
  };
  group?.charts.push(chart);

  const toT = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    return t0 + ((px - pad.l) / (W - pad.l - pad.r)) * (t1 - t0);
  };
  hit.addEventListener('pointermove', (ev) => (group ? group.show(toT(ev)) : chart.showAt(toT(ev))));
  hit.addEventListener('pointerdown', (ev) => (group ? group.show(toT(ev)) : chart.showAt(toT(ev))));
  hit.addEventListener('pointerleave', () => (group ? group.hide() : chart.hide()));
  return wrap;
}

// Horizontal bars for per-cylinder misfire counts (one measure, one colour).
export function barList(rows, { unit = '', color = '--series-1' } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const list = document.createElement('div');
  list.className = 'bars';
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'bar-row';
    const label = document.createElement('span');
    label.className = 'bar-label';
    label.textContent = r.label;
    const track = document.createElement('span');
    track.className = 'bar-track';
    const fill = document.createElement('span');
    fill.className = 'bar-fill';
    fill.style.width = `${(r.value / max) * 100}%`;
    fill.style.background = `var(${r.color ?? color})`;
    track.appendChild(fill);
    const value = document.createElement('span');
    value.className = 'bar-value';
    value.textContent = `${r.value}${unit}`;
    row.append(label, track, value);
    row.title = `${r.label}: ${r.value}${unit}`;
    list.appendChild(row);
  }
  return list;
}
