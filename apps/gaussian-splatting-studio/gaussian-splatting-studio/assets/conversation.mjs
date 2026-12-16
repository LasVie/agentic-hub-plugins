const PAGE_SIZE = 40;
const FOLLOW_DISTANCE = 32;

export function shouldFollow({scrollHeight, scrollTop, clientHeight}) {
  return scrollHeight - scrollTop - clientHeight <= FOLLOW_DISTANCE;
}

export function mergeConversation(existing, incoming) {
  const pages = new Map(existing.map(entry => [entry.sequence, entry]));
  for (const entry of incoming) {
    if (Number.isSafeInteger(entry?.sequence) && entry.sequence > 0) pages.set(entry.sequence, entry);
  }
  const ordered = [...pages.values()].sort((a, b) => a.sequence - b.sequence);
  const answers = new Set(ordered.filter(entry => entry.type === 'answer').map(entry => entry.id));
  const currentQuestions = new Map(ordered.filter(entry => entry.type === 'question').map(entry => [entry.id, entry.sequence]));
  return ordered.filter(entry => entry.type !== 'question' ||
    (currentQuestions.get(entry.id) === entry.sequence && !answers.has(entry.answerId)));
}

export function mountConversation({scroll, rows, earlier, resume, empty, count, fetchPage, makeCard}) {
  let scope, generation = 0, entries = [], total = 0, before = null;
  let following = true, unread = 0, publishedVersion, loadedVersion, inFlight;
  const cards = new Map();
  const atEnd = () => { scroll.scrollTop = scroll.scrollHeight; };

  function syncControls() {
    empty.hidden = Boolean(entries.length);
    count.textContent = total ? `${total} 条` : '';
    resume.hidden = following || !entries.length;
    resume.textContent = unread ? `查看 ${unread} 条新消息 ↓` : '返回最新 ↓';
    earlier.hidden = before === null;
    earlier.disabled = Boolean(inFlight);
  }

  function changePosition() {
    following = shouldFollow(scroll);
    if (following) unread = 0;
    syncControls();
  }

  function paint(page, older) {
    const oldHeight = scroll.scrollHeight, oldTop = scroll.scrollTop;
    const viewportTop = scroll.getBoundingClientRect().top;
    const oldAnchor = !following && !older
      ? Array.from(rows.children).find(item => item.getBoundingClientRect().bottom >= viewportTop) : null;
    const oldAnchorTop = oldAnchor?.getBoundingClientRect().top;
    const floor = entries[0]?.sequence;
    const ceiling = entries.at(-1)?.sequence;
    const merged = mergeConversation(entries, page.entries ?? []);
    if (older || floor === undefined || merged[0]?.sequence < floor) before = page.nextBefore ?? null;
    total = Number.isSafeInteger(page.total) ? page.total : Math.max(total, merged.length);
    const latest = merged.at(-1)?.sequence;
    const fragment = rows.ownerDocument.createDocumentFragment();
    const addedAtEnd = ceiling === undefined ? 0 : merged.filter(entry => entry.sequence > ceiling).length;
    for (const entry of merged) {
      const saved = cards.get(entry.sequence);
      const stamp = JSON.stringify(entry);
      if (saved?.stamp === stamp) continue;
      const card = makeCard(entry);
      card.dataset.sequence = entry.sequence;
      if (saved) saved.card.replaceWith(card);
      else if (ceiling !== undefined && entry.sequence > ceiling) {
        card.classList.add('conversation-arrival');
        fragment.append(card);
      } else {
        const anchor = Array.from(rows.children).find(item => Number(item.dataset.sequence) > entry.sequence);
        rows.insertBefore(card, anchor ?? null);
      }
      cards.set(entry.sequence, {card, stamp});
    }
    rows.append(fragment);
    const currentSequences = new Set(merged.map(entry => entry.sequence));
    for (const [sequence, item] of cards) if (!currentSequences.has(sequence)) {
      item.card.remove();
      cards.delete(sequence);
    }
    entries = merged;
    scroll.dataset.messages = String(entries.length);
    if (following && !older) {
      unread = 0;
      atEnd();
      // The first page can acquire its height after the WorkSwarm dock opens.
      requestAnimationFrame(() => { if (following) atEnd(); });
    } else if (older) scroll.scrollTop = oldTop + scroll.scrollHeight - oldHeight;
    else {
      unread += addedAtEnd;
      if (oldAnchor?.isConnected) scroll.scrollTop = oldTop + oldAnchor.getBoundingClientRect().top - oldAnchorTop;
    }
    if (latest !== undefined) scroll.dataset.latestSequence = String(latest);
    syncControls();
  }

  async function refresh({older = false} = {}) {
    if (inFlight || scope === undefined || older && before === null) return;
    const ticket = {};
    inFlight = ticket;
    const context = generation;
    const version = publishedVersion;
    syncControls();
    try {
      let page = await fetchPage(scope, older ? before : null, PAGE_SIZE);
      if (context !== generation) return;
      if (!older && entries.length && page.entries?.length && page.entries[0].sequence > entries.at(-1).sequence + 1) {
        const newest = page;
        let cursor = page.nextBefore;
        const combined = [...page.entries];
        while (cursor !== null && combined[0].sequence > entries.at(-1).sequence + 1) {
          page = await fetchPage(scope, cursor, PAGE_SIZE);
          if (context !== generation) return;
          if (!page.entries?.length || page.nextBefore === cursor) break;
          combined.unshift(...page.entries);
          cursor = page.nextBefore ?? null;
        }
        page = {...newest, entries: combined, nextBefore: cursor};
      }
      paint(page, older);
      if (!older) loadedVersion = version;
      scroll.removeAttribute('data-error');
    } catch {
      if (context === generation) scroll.dataset.error = 'true';
    } finally {
      if (inFlight === ticket) {
        inFlight = undefined;
        syncControls();
      }
    }
  }

  function update(nextScope, status) {
    if (nextScope !== scope) {
      generation += 1;
      scope = nextScope;
      entries = [];
      total = unread = 0;
      before = null;
      following = true;
      loadedVersion = undefined;
      inFlight = undefined;
      cards.clear();
      rows.replaceChildren();
      delete scroll.dataset.latestSequence;
      scroll.dataset.messages = '0';
      syncControls();
    }
    publishedVersion = status?.latestSequence ?? (status ? 0 : undefined);
    if (status && (publishedVersion !== loadedVersion || status.total !== total)) void refresh();
  }

  function locate(sequence) {
    const item = cards.get(sequence)?.card;
    if (!item) return false;
    item.focus({preventScroll: true});
    const y = item.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    following = false;
    scroll.scrollTop += y - 8;
    syncControls();
    return true;
  }

  scroll.addEventListener('scroll', changePosition, {passive: true});
  earlier.addEventListener('click', () => { void refresh({older: true}); });
  resume.addEventListener('click', () => { following = true; unread = 0; atEnd(); syncControls(); });
  return {update, locate};
}
