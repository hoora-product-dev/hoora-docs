/**
 * Every password box gets an eye button that shows or hides what was typed. Password boxes
 * drawn later (sign-in, password setup, admin dialogs) are picked up automatically.
 */
import { icon } from '../vendor/icons.js';

function enhance(input) {
  if (input.dataset.passwordToggle) return;
  input.dataset.passwordToggle = 'true';
  const wrap = document.createElement('span');
  wrap.className = 'password-field';
  input.before(wrap);
  wrap.append(input);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'password-toggle';
  const update = () => {
    const shown = input.type === 'text';
    button.innerHTML = icon(shown ? 'eyeOff' : 'eye');
    button.setAttribute('aria-label', shown ? 'Hide password' : 'Show password');
    button.setAttribute('aria-pressed', String(shown));
    button.title = shown ? 'Hide password' : 'Show password';
  };
  button.addEventListener('mousedown', (event) => event.preventDefault()); // keep the caret
  button.addEventListener('click', () => {
    input.type = input.type === 'password' ? 'text' : 'password';
    update();
    input.focus();
  });
  // A submitted form never leaves the password visible.
  input.form?.addEventListener('submit', () => {
    input.type = 'password';
    update();
  });
  update();
  wrap.append(button);
}

export function enablePasswordToggles(root = document) {
  const scan = (node) => {
    if (node.nodeType !== 1) return;
    if (node.matches('input[type="password"]')) enhance(node);
    node.querySelectorAll?.('input[type="password"]').forEach(enhance);
  };
  scan(root.body || root);
  new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach(scan);
  }).observe(root.body || root, { childList: true, subtree: true });
}
