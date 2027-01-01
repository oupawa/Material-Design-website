import { DEFAULT_GOALS } from '../utils/statusGoals';
import { formatLocalDateKey, inDateWindow, type ReceiptActivity, type StatusHealthPayload, type StatusOverviewPayload } from '../utils/siteStatus';
import { metric, series } from '../utils/statusTrends';

export type ReceiptPeriod = 'day' | 'week' | 'month';
type Group = {
  name: string;
  rows: [string, string][];
  share?: { label: string; percent: number };
  chart?: { label: string; points: (number | null)[] };
};
const minutes = (n: number) => n >= 60 ? Math.floor(n / 60) + 'h ' + n % 60 + 'm' : n + 'm';
const count = (n: number) => n.toLocaleString('en-US');

export function receiptData(ov: StatusOverviewPayload, health: StatusHealthPayload | null,
  activity: ReceiptActivity | null, period: ReceiptPeriod, selected: Set<string>) {
  const today = formatLocalDateKey(ov.serverNow);
  const days = period === 'day' ? 1 : period === 'week' ? 7 : 30;
  const groups: Group[] = [];
  const selectedPC = selected.has('now') && !ov.hidden.includes('now');
  const pc = selectedPC && ov.presence?.online ? ov.presence : null;
  let summary = '';
  if (ov.hidden.includes('receipt')) return { groups, summary, today, days };
  if (selected.has('notice') && !ov.hidden.includes('notice') && ov.notice?.text) {
    groups.push({ name: '近况留言', rows: [['', ov.notice.text]] });
  }
  if (selectedPC) {
    const apps = period === 'day' ? { activeMinutes: ov.activeMinutesToday, topApp: ov.topAppsToday?.[0] } : activity?.[period];
    const total = apps?.activeMinutes;
    const top = apps?.topApp;
    const group: Group = { name: '电脑活动', rows: [] };
    if (period === 'day') {
      group.rows.push(['此刻', pc ? (pc.appName || '在线') : '暂时离开']);
      if (pc?.media?.title && selected.has('media')) group.rows.push([pc.media.playing ? '正在播放' : '已暂停', pc.media.title]);
    }
    if (total) group.rows.push(['活跃时长', minutes(total)]);
    if (top && total) {
      const name = 'name' in top ? top.name : top.appName;
      group.rows.push(['常用应用', name]);
      group.share = { label: '占活跃时长', percent: Math.min(100, Math.round(top.minutes * 100 / total)) };
    }
    if (total) summary = (period === 'day' ? '今天' : '这段时间') + '，电脑陪伴了我 ' + minutes(total) + '。';
    if (group.rows.length) groups.push(group);
  }
  if (selected.has('place') && !ov.hidden.includes('place') && ov.place) {
    groups.push({ name: '所在区域', rows: [['模糊位置', [ov.place.city, ov.place.region].filter(Boolean).join(' · ') || '已模糊定位']] });
  }
  if (selected.has('health') && !ov.hidden.includes('health') && health && !health.hidden && health.today === today) {
    const stepGoal = health.goals?.steps ?? DEFAULT_GOALS.steps;
    const rows = inDateWindow(health.daily, today, days);
    const steps = metric(rows, 'steps');
    const sleep = metric(rows, 'sleepMinutes');
    const exercise = metric(rows, 'exerciseMinutes');
    const watch: Group = { name: '手表记录', rows: [] };
    if (steps.sum != null) {
      watch.rows.push([days === 1 ? '今日步数' : '累计步数', count(steps.sum) + ' 步']);
      if (days > 1) watch.rows.push(['日均步数', count(steps.mean!) + ' 步 · ' + steps.days + ' 天']);
      if (days === 1) {
        watch.share = { label: '步数目标 ' + count(stepGoal), percent: Math.floor(steps.sum * 100 / stepGoal) };
        summary = steps.sum >= stepGoal ? '今天走了 ' + count(steps.sum) + ' 步，达成了步数目标。' : '今天的脚步，累计 ' + count(steps.sum) + ' 步。';
      } else {
        summary = '在有记录的 ' + steps.days + ' 天里，走了 ' + count(steps.sum) + ' 步。';
        watch.chart = { label: '每日步数', points: series(rows, today, days, 'steps').map(p => p.value) };
      }
    }
    if (sleep.mean != null) watch.rows.push([days === 1 ? '昨晚睡眠' : '平均睡眠', minutes(sleep.mean)]);
    if (exercise.sum != null) watch.rows.push(['累计运动', exercise.sum + ' 分钟']);
    if (days === 1 && rows[0]?.restingHr != null) watch.rows.push(['静息心率', Math.round(rows[0].restingHr) + ' bpm']);
    if (!watch.chart && days === 1 && health.heartRateToday.length > 1) {
      watch.chart = { label: '今日心率 · 已同步时段', points: health.heartRateToday.map(p => p.avgBpm) };
    }
    if (!watch.chart && days > 1 && sleep.days) {
      watch.chart = { label: '每日睡眠时长', points: series(rows, today, days, 'sleepMinutes').map(p => p.value) };
    }
    if (watch.rows.length || watch.chart) groups.push(watch);
  }
  if (!summary) summary = pc?.appName ? '当前应用 · ' + pc.appName : '把这一刻，留在今天的记录里。';
  return { groups, summary, today, days };
}

export function drawReceipt(canvas: HTMLCanvasElement, data: ReturnType<typeof receiptData>,
  title: string, author: string, style: string, palettes: Record<string, Record<string, string>>) {
  const ctx = canvas.getContext('2d')!;
  const css = getComputedStyle(document.documentElement);
  const token = (key: string) => palettes[style]?.['--md-sys-color-' + key] || css.getPropertyValue('--md-sys-color-' + key).trim();
  const retro = style === 'retro';
  const ink = token('on-surface');
  const muted = token('on-surface-variant');
  const primary = retro ? ink : token('primary');
  const track = token('surface-container-highest');
  const paper = token(retro ? 'surface-container-low' : 'surface-container-lowest');
  const { groups, summary, today, days } = data;
  const font = (size: number, weight = 650) => { ctx.font = weight + ' ' + size + 'px ' +
    (retro ? 'Consolas, monospace' : '"Google Sans Flex", "Microsoft YaHei", sans-serif'); };
  const write = (value: string, x: number, y: number, size: number, color: string, width: number, right = false) => {
    font(size);
    ctx.textAlign = right ? 'right' : 'left';
    ctx.fillStyle = color;
    const letters = Array.from(value);
    if (ctx.measureText(value).width > width) {
      while (letters.length && ctx.measureText(letters.join('') + '…').width > width) letters.pop();
      value = letters.join('') + '…';
    }
    ctx.fillText(value, x, y);
  };
  const strip = (x: number, y: number, w: number, h: number, color: string, radius = 8) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, retro ? 0 : radius);
    ctx.fillStyle = color;
    ctx.fill();
  };
  const separator = (y: number) => {
    ctx.beginPath();
    ctx.setLineDash([10, 9]);
    ctx.strokeStyle = token('outline-variant');
    ctx.lineWidth = 2;
    ctx.moveTo(84, y);
    ctx.lineTo(816, y);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  const long = (s: string) => Array.from(s).join('').match(/.{1,21}/gu) ?? [];
  const height = groups.reduce((h, g) => h + 100 + (g.share ? 84 : 0) + (g.chart ? 146 : 0) +
    g.rows.reduce((sum, [key, v]) => sum + (key ? 54 : 48 * long(v).length), 0), 474);
  canvas.height = height;
  const bottom = height - 40;
  strip(0, 0, 900, height, token('surface-container-high'), 0);
  ctx.fillStyle = paper;
  ctx.beginPath();
  ctx.moveTo(36, bottom);
  ctx.arcTo(36, 32, 864, 32, 32);
  ctx.arcTo(864, 32, 864, bottom, 32);
  for (let x = 864; x > 36; x -= 24) {
    ctx.lineTo(x, bottom);
    ctx.lineTo(x - 12, bottom - 12);
  }
  ctx.closePath();
  ctx.fill();
  strip(68, 66, 764, 210, retro ? token('surface-container') : token('primary-container'), 28);
  const onHero = retro ? ink : token('on-primary-container');
  write(title, 96, 119, 34, onHero, 490);
  write(days === 1 ? '今日小票' : '近 ' + days + ' 天', 803, 119, 28, onHero, 200, true);
  write(today.replaceAll('-', ' / '), 96, 169, 26, onHero, 700);
  write(summary, 96, 233, 31, onHero, 708);
  let y = 298;
  const description = [title, today, summary];
  for (const group of groups) {
    write(group.name, 90, y + 42, 32, primary, 715);
    description.push(group.name);
    y += 57;
    for (const [label, val] of group.rows) {
      description.push(label + ' ' + val);
      if (!label) {
        for (const line of long(val)) {
          write(line, 90, y + 38, 31, ink, 720);
          y += 48;
        }
      } else {
        write(label, 90, y + 39, 29, muted, 210);
        write(val, 810, y + 39, 32, ink, 490, true);
        y += 54;
      }
    }
    if (group.share) {
      const { label, percent } = group.share;
      description.push(label + ' ' + percent + '%');
      write(label, 90, y + 34, 26, muted, 530);
      write(percent + '%', 810, y + 34, 27, primary, 160, true);
      strip(90, y + 53, 720, 16, track);
      if (percent > 0) strip(90, y + 53, Math.min(100, percent) * 7.2, 16, primary);
      y += 84;
    }
    if (group.chart) {
      const { label, points } = group.chart;
      const max = Math.max(1, ...points.map(n => n || 0));
      const w = 720 / points.length;
      write(label, 90, y + 34, 26, muted, 690);
      points.forEach((n, i) => {
        if (n == null) return;
        const h = Math.max(5, n * 77 / max);
        strip(90 + i * w, y + 130 - h, w * .78, h, retro ? ink : token('tertiary'));
      });
      y += 146;
    }
    separator(y + 20);
    y += 43;
  }
  let x = 90;
  let seed = Number(today.replaceAll('-', '')) + days;
  while (x < 801) {
    seed = (seed * 16807) % 2147483647;
    const w = 2 + seed % 7;
    strip(x, y + 11, w, 50, ink, 0);
    x += w + 3 + seed % 3;
  }
  write('SONETTO  /  STATUS', 90, y + 104, 22, muted, 375);
  write(author, 810, y + 104, 23, primary, 320, true);
  canvas.setAttribute('aria-label', description.join('，'));
}
