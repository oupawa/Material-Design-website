import { DEFAULT_GOALS, GOAL_KEYS, parseGoals } from '../utils/statusGoals';
import { PRESENCE_TTL_MS, type StatusAdminPayload } from '../utils/siteStatus';

const HOUR = 3_600_000;
function age(ms: number) {
  if (ms < 60_000) return Math.max(0, Math.floor(ms / 1000)) + ' 秒前';
  if (ms < HOUR) return Math.floor(ms / 60_000) + ' 分钟前';
  if (ms < HOUR * 24) return Math.floor(ms / HOUR) + ' 小时前';
  return Math.floor(ms / HOUR / 24) + ' 天前';
}

export function bindDevices(root: HTMLElement, post: (payload: Record<string, unknown>, message: string) => void) {
  const stealth = root.querySelector<HTMLButtonElement>('#device-stealth')!;
  const info = root.querySelector<HTMLElement>('#device-privacy')!;
  const timeline = root.querySelector<HTMLInputElement>('#device-timeline')!;
  const timestamp = root.querySelector<HTMLElement>('#device-read-time')!;
  const mode = root.querySelector<HTMLSelectElement>('#device-delay')!;
  const detail = root.querySelector<HTMLElement>('#device-delay-state')!;
  const save = root.querySelector<HTMLButtonElement>('#device-save-delay')!;
  const goalsForm = root.querySelector<HTMLFormElement>('#device-goals')!;
  const saveGoals = goalsForm.querySelector('button')!;
  const field = (key: string) => goalsForm.elements.namedItem(key) as HTMLInputElement;
  const readGoals = () => parseGoals(Object.fromEntries(GOAL_KEYS.map(key => [key, field(key).valueAsNumber])));
  const validateGoals = () => {
    const goals = readGoals();
    saveGoals.disabled = !unlocked || !goals || GOAL_KEYS.every(key => goals[key] === (state?.goals ?? DEFAULT_GOALS)[key]);
  };
  let state: StatusAdminPayload | undefined;
  let readAt = 0;
  let unlocked = false;
  const enable = (ready: boolean) => {
    unlocked = ready && Boolean(state);
    root.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('button, input, select').forEach(input => {
      input.disabled = !unlocked;
    });
    validateGoals();
    mode.disabled = !unlocked || !timeline.checked;
    save.disabled = !unlocked || (timeline.checked ? Number(mode.value) : null) === state?.timelineDelay;
  };
  const refresh = () => {
    if (!state) return;
    const now = state.serverNow + Math.max(0, Date.now() - readAt);
    const meta = state.meta;
    const clocks = { now: meta.lastPresenceAt, place: meta.lastPlaceAt, health: meta.lastHealthAt };
    for (const source of ['now', 'place', 'health'] as const) {
      const item = root.querySelector<HTMLElement>('[data-device="' + source + '"]')!;
      const chip = item.querySelector<HTMLElement>('[data-device-state]')!;
      const time = item.querySelector<HTMLElement>('[data-device-time]')!;
      const button = item.querySelector<HTMLButtonElement>('button')!;
      const paused = state.paused.includes(source);
      const stamp = clocks[source];
      const elapsed = stamp ? now - stamp : Infinity;
      const live = source === 'now' && state.presence?.online && state.presence.expiresAt > now && elapsed < PRESENCE_TTL_MS;
      const missing = !state.tokenConfigured || (source === 'now' && !state.doConfigured);
      const expired = source === 'place' && state.place?.updatedAt && Math.floor(state.place.updatedAt / HOUR) * HOUR + 24 * HOUR <= now;
      const warning = missing || !stamp || (source === 'now' ? !live : elapsed >= 24 * HOUR || expired);
      const label = paused ? '已暂停' : missing ? '配置不完整' : !stamp ? '等待首次同步'
        : source === 'now' ? live ? '在线' : '离线或空闲'
        : expired ? '位置已过期' : warning ? '超过一天未同步' : '已同步';
      chip.textContent = label;
      chip.className = 'rounded-full px-2 py-1 text-[11px] font-semibold ' + (paused
        ? 'bg-surface-container-highest text-on-surface-variant' : warning
          ? 'bg-tertiary-container text-on-tertiary-container' : 'bg-primary-container text-on-primary-container');
      const latest = stamp ? age(elapsed) + '同步' : '还没有上报记录';
      const visibility = paused || state.stealth || state.hidden.includes(source) ? '未公开' : '允许公开';
      const hint = paused ? '' : missing ? ' · 检查上报配置' : source !== 'now' && warning ? ' · 请检查手机同步任务' : '';
      time.textContent = [source === 'now' ? live && state.presence?.appName || '电脑活动' : source === 'place' ?
        state.place?.city || '模糊位置' : '手表健康', visibility, latest].join(' · ') + hint;
      time.title = stamp ? new Date(stamp).toLocaleString('zh-CN', { hour12: false }) : '';
      button.textContent = paused ? '恢复同步' : '暂停同步';
      button.setAttribute('aria-label', button.textContent + ' · ' + item.querySelector('h4')!.textContent);
    }
  };

  stealth.addEventListener('click', () => {
    if (!unlocked || !state) return;
    post({ action: 'set_stealth', enabled: !state.stealth }, state.stealth ? '已恢复原有公开设置' : '已开启隐身');
  });
  root.querySelectorAll<HTMLButtonElement>('[data-device-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!unlocked || !state) return;
      const source = btn.dataset.deviceToggle;
      const enabled = state.paused.some(s => s === source);
      post({ action: 'set_device', source, enabled }, enabled ? '设备已恢复同步' : '设备同步已暂停');
    });
  });
  goalsForm.addEventListener('input', validateGoals);
  goalsForm.addEventListener('submit', event => {
    event.preventDefault();
    const goals = readGoals();
    if (unlocked && goals && !saveGoals.disabled) post({ action: 'set_goals', goals }, '每日目标已保存');
  });
  timeline.addEventListener('change', () => enable(unlocked));
  mode.addEventListener('change', () => enable(unlocked));
  save.addEventListener('click', () => {
    if (!unlocked || save.disabled) return;
    post({ action: 'set_timeline', delay: timeline.checked ? Number(mode.value) : null }, '时间轴设置已保存');
  });

  return {
    enable,
    render(data: StatusAdminPayload) {
      state = data;
      for (const key of GOAL_KEYS) field(key).value = String((data.goals ?? DEFAULT_GOALS)[key]);
      readAt = Date.now();
      info.textContent = data.stealth ? '隐身中 · 所有公开模块已隐藏。设备继续同步，退出后恢复原设置。'
        : '隐身会临时隐藏全部公开内容，不改变设备与模块设置。';
      stealth.querySelector('span')!.textContent = data.stealth ? '退出隐身' : '一键隐身';
      timestamp.textContent = '刷新于 ' + new Date(data.serverNow).toLocaleTimeString('zh-CN', { hour12: false }) + ' · 以下为刷新时的同步状态';
      timeline.checked = data.timelineDelay != null;
      mode.value = String(data.timelineDelay ?? 30);
      detail.textContent = data.timelineDelay == null ? '当前未开启，不记录时间轴。'
        : data.hidden.includes('now') || data.paused.includes('now') || data.stealth ? '电脑活动未公开，时间轴已暂停。'
        : data.timelineDelay ? `当前按 5 分钟归类，延迟 ${data.timelineDelay} 分钟展示。` : '每 5 分钟归类后展示。';
      refresh();
    },
    clear() {
      state = undefined;
      goalsForm.reset();
      enable(false);
      info.textContent = '等待刷新设备状态';
      detail.textContent = timestamp.textContent = '';
      timeline.checked = false;
      mode.value = '30';
      root.querySelectorAll<HTMLElement>('[data-device-time], [data-device-state]').forEach(el => {
        el.textContent = el.title = '';
      });
    },
  };
}
