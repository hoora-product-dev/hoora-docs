/**
 * Home search: "Search" stays still and the word after it rolls up slowly to the next one
 * ("SOPs" → "Customer App" → "Admin Panel"…). The rolling word sits over the empty box and
 * hides as soon as you type. With reduced motion the word just changes.
 */
export function rollingHint(input, words, every = 2800) {
  const list = [...new Set(words.filter(Boolean))];
  const form = input?.closest('form');
  if (!form || list.length < 2 || form.querySelector('.search-roll')) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hint = document.createElement('span');
  hint.className = 'search-roll';
  hint.setAttribute('aria-hidden', 'true');
  hint.innerHTML =
    'Search <span class="search-roll-window"><span class="search-roll-word"></span></span>';
  const box = hint.querySelector('.search-roll-window');
  let index = 0,
    current = hint.querySelector('.search-roll-word');
  current.textContent = `“${list[0]}”`;
  input.dataset.placeholder = input.placeholder;
  input.placeholder = '';
  form.append(hint);
  const place = () => {
    const style = getComputedStyle(input);
    hint.style.left = `${input.offsetLeft + parseFloat(style.paddingLeft)}px`;
    hint.style.font = style.font;
  };
  const sync = () => hint.classList.toggle('hidden', !!input.value);
  place();
  sync();
  addEventListener('resize', place);
  input.addEventListener('input', sync);
  const timer = setInterval(() => {
    if (!hint.isConnected) {
      clearInterval(timer);
      removeEventListener('resize', place);
      return;
    }
    if (input.value || document.hidden) return;
    index = (index + 1) % list.length;
    const next = document.createElement('span');
    next.className = 'search-roll-word';
    next.textContent = `“${list[index]}”`;
    if (still) {
      current.replaceWith(next);
      current = next;
      return;
    }
    next.classList.add('enter');
    box.append(next);
    next.getBoundingClientRect();
    current.classList.add('leave');
    next.classList.remove('enter');
    const old = current;
    current = next;
    setTimeout(() => old.remove(), 700);
  }, every);
}
