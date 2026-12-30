export const MAX_LIKE_IDS_PER_QUERY = 60;

export function* likeBatches(ids: string[]) {
  for (let offset = 0; offset < ids.length; offset += MAX_LIKE_IDS_PER_QUERY) {
    yield ids.slice(offset, offset + MAX_LIKE_IDS_PER_QUERY);
  }
}

export interface MomentLikeState {
  count: number;
  liked: boolean;
  pending: boolean;
  saved: boolean;
  operation?: string;
}

// Keep the same operation ID after a lost response so a retry cannot double-count.
export async function toggleMomentLike(
  state: MomentLikeState,
  id: string,
  render: () => void,
  signal: AbortSignal
): Promise<boolean> {
  if (state.pending) return true;
  const { count, liked } = state;
  state.pending = true;
  state.liked = !liked;
  state.count = Math.max(0, count + (liked ? -1 : 1));
  render();
  try {
    state.operation ??= crypto.randomUUID();
    const response = await fetch('/api/likes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action: liked ? 'unlike' : 'like', operation: state.operation }),
      signal,
    });
    if (!response.ok) throw new Error();
    const data = (await response.json()) as { persisted?: boolean; count?: number };
    if (!data.persisted || typeof data.count !== 'number') throw new Error();
    state.count = data.count;
    state.saved = true;
    state.operation = undefined;
    return true;
  } catch {
    state.count = count;
    state.liked = liked;
    return false;
  } finally {
    state.pending = false;
    render();
  }
}
