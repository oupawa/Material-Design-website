import { DEFAULT_GOALS } from '../utils/statusGoals';
import { compareWeeks } from '../utils/statusTrends';
import type { StatusHealthPayload } from '../utils/siteStatus';

const number = (n: number) => n.toLocaleString('en-US');
const score = (n: number | null, suffix: string) => n == null ? '—' : number(n) + suffix;
const duration = (n: number) => Math.floor(n / 60) + 'h ' + n % 60 + 'm';

export function renderTrends(el: HTMLElement, data: StatusHealthPayload) {
  const stepGoal = data.goals?.steps ?? DEFAULT_GOALS.steps;
  const steps = data.daily.find(d => d.date === data.today)?.steps;
  const pct = steps == null ? null : Math.floor(steps * 100 / stepGoal);
  const rec = data.records;
  const labels = { steps: '步数', sleepMinutes: '睡眠', exerciseMinutes: '运动' };
  const comparison = compareWeeks(data.daily, data.today).map(({ key, current, previous, delta }) => {
    const unit = key === 'steps' ? ' 步' : ' 分';
    const amount = (n: number | null) => key === 'sleepMinutes' && n != null ? duration(n) : score(n, unit);
    const diff = delta == null ? '—' : delta === 0 ? '持平' : (delta > 0 ? '+' : '−') + number(Math.abs(delta)) + unit;
    return `<tr class="text-right"><th scope="row" class="py-2 text-left font-semibold whitespace-nowrap">${labels[key]}</th>
      <td class="font-bold">${amount(current.mean)}<span class="block text-xs font-normal text-on-surface-variant">${current.days} 天</span></td>
      <td>${amount(previous.mean)}<span class="block text-xs text-on-surface-variant">${previous.days} 天</span></td>
      <td class="font-semibold text-primary">${diff}</td></tr>`;
  }).join('');
  el.innerHTML = `
    <div class="flex flex-wrap items-center gap-3 rounded-[22px] bg-primary-container p-4 text-on-primary-container sm:gap-6 sm:p-5">
      <div class="flex items-center gap-3">
        <div class="relative grid h-20 w-20 shrink-0 place-items-center">
          <svg viewBox="0 0 80 80" class="absolute inset-0 -rotate-90" fill="none" stroke="currentColor" stroke-width="7" aria-hidden="true">
            <circle cx="40" cy="40" r="35" opacity=".15"/>
            ${pct ? `<circle cx="40" cy="40" r="35" pathLength="100" stroke-linecap="round" stroke-dasharray="${Math.min(100, pct)} 100"/>` : ''}
          </svg>
          <strong class="text-base">${pct == null ? '—' : pct > 999 ? '999%+' : pct + '%'}</strong>
        </div>
        <div><h3 class="text-sm font-bold">今日步数目标</h3>
          <p class="mt-1 text-xs text-balance">${number(stepGoal)} 步 · ${steps == null ? '待同步' : steps >= stepGoal ? '已达成' : '还差 ' + number(stepGoal - steps) + ' 步'}</p>
        </div>
      </div>
      ${rec ? `<div class="grid flex-1 basis-64 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
        <div><strong class="block text-sm">连续运动 ${rec.streakDays} 天</strong>${rec.streakEnd === data.today ? '截至今天' : '截至昨天，今天待同步'}</div>
        <div><strong class="block text-sm">历史单日最佳</strong>${score(rec.bestSteps, ' 步')} · ${score(rec.bestExercise, ' 分钟')}</div>
        <div><strong class="block text-sm">本月累计 · ${rec.monthDays} 天</strong>${score(rec.monthSteps, ' 步')} · ${score(rec.monthExercise, ' 分钟')}</div>
      </div>` : ''}
    </div>
    <div class="mt-4">
      <div class="rounded-[22px] bg-surface-container p-4">
        <h3 class="text-base font-bold">两周对比</h3>
        <p class="mt-1 text-[11px] text-on-surface-variant">近 7 天含今天，仅按已同步天数计算</p>
        <table class="mt-3 w-full text-[11px] sm:text-xs" aria-label="最近七天与前七天的日均值">
          <thead class="text-right text-on-surface-variant"><tr><th class="text-left">日均</th><th>近 7 天</th><th>前 7 天</th><th>变化</th></tr></thead>
          <tbody>${comparison}</tbody>
        </table>
      </div>
    </div>`;
}
