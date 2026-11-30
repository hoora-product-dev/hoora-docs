/**
 * Home search: "Search for" stays still and the rest is typed out slowly, held, then erased
 * before the next one ("SOPs", "Customer App", "Customer App v5.13.0"…). It sits over the
 * empty box and hides as soon as you type. With reduced motion the words just change.
 */
export function rollingHint(input, words) {
  const list = [...new Set(words.filter(Boolean).map((word) => word.trim()))];
  const form = input?.closest('form');
  if (!form || list.length < 2 || form.querySelector('.search-roll')) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hint = document.createElement('span');
  hint.className = 'search-roll';
  hint.setAttribute('aria-hidden', 'true');
  hint.innerHTML =
    '<span>Search for</span><span class="search-roll-word"></span><span class="search-roll-caret"></span>';
  const word = hint.querySelector('.search-roll-word');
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
  let index = 0,
    shown = 0,
    erasing = false;
  function step() {
    if (!hint.isConnected) return removeEventListener('resize', place);
    if (input.value || document.hidden) return setTimeout(step, 500);
    const text = list[index];
    if (still) {
      word.textContent = text;
      index = (index + 1) % list.length;
      return setTimeout(step, 3000);
    }
    shown += erasing ? -1 : 1;
    word.textContent = text.slice(0, shown);
    let wait = erasing ? 45 : 110;
    if (!erasing && shown >= text.length) {
      erasing = true;
      wait = 2000;
    } else if (erasing && shown <= 0) {
      erasing = false;
      index = (index + 1) % list.length;
      wait = 450;
    }
    setTimeout(step, wait);
  }
  setTimeout(step, 600);
}
