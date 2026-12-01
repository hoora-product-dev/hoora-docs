/** Account and administration live in one avatar menu in the topbar. */
export const settingsLinks = (member) => {
  if (!member) return [];
  if (member.role !== 'admin')
    return [
      ['account', 'user', 'Account'],
      ['access', 'users', 'Teams'],
    ];
  return [
    ['account', 'user', 'Account'],
    ['access', 'users', 'Access'],
    ['folders', 'folder', 'Structure'],
    ['activity', 'list', 'Activity'],
    ['feedback', 'chat', 'Feedback'],
  ];
};

/**
 * Profile: on phones, the Profile tab in the bottom bar opens this page instead of the
 * avatar menu: who you are, your settings, the theme and sign out.
 */
export function profilePage({ state, e, icon, avatar, theme, role }) {
  const member = state.member;
  if (!member) return '';
  const item = (inner, attrs, extra = '') =>
    `<${attrs.startsWith('href') ? 'a' : 'button type="button"'} class="profile-item${extra}" ${attrs}>${inner}</${attrs.startsWith('href') ? 'a' : 'button'}>`;
  const links = settingsLinks(member)
    .map(([route, glyph, label]) =>
      item(`${icon(glyph)}<span>${label}</span>${icon('chevron')}`, `href="#/${route}"`),
    )
    .join('');
  return `<main id="main" class="settings-content profile-page"><section class="profile-card"><span class="user-avatar profile-avatar">${avatar}</span><div class="profile-identity"><h1>${e(String(member.name || member.email).replace(/\s+/g, ' '))}</h1><p>${e(member.email)}</p>${role ? `<span class="badge published">${e(role)}</span>` : ''}</div></section><nav class="profile-list" aria-label="Settings">${links}</nav><div class="profile-list">${item(`${icon(theme === 'dark' ? 'sun' : 'moon')}<span>${theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>`, 'data-action="theme"')}${item(`${icon('logout')}<span>Sign out</span>`, 'data-action="logout"', ' danger')}</div></main>`;
}

/** role: given in the sidebar, where the menu shows your name and role beside your photo. */
export function accountMenu({ state, e, icon, avatar, theme, role = '' }) {
  const member = state.member;
  if (!member) return '';
  const unread = state.unreadNoticeCount || 0;
  // In the sidebar (role given): Account (and Teams for non-admins), Notifications with its
  // count, and for admins one "Admin settings" entry that opens the admin view.
  const links = role
    ? [
        ...settingsLinks(member).filter(
          ([route]) => route === 'account' || (route === 'access' && member.role !== 'admin'),
        ),
        ['notifications', 'bell', 'Notifications', unread],
        ...(member.role === 'admin' ? [['access', 'settings', 'Admin settings']] : []),
      ]
    : settingsLinks(member);
  return `<details class="account-menu"><summary aria-label="Account and settings" title="${e(member.name || member.email)}"><span class="user-avatar">${avatar}</span>${role && unread ? '<span class="menu-dot" aria-hidden="true"></span>' : ''}${role ? `<span class="account-menu-name"><strong>${e(String(member.name || member.email).replace(/\s+/g, ' '))}</strong><small>${e(role)}</small></span>${icon('more')}` : ''}</summary><div class="account-menu-panel"><div class="account-menu-identity"><strong>${e(member.name || member.email)}</strong><small>${e(member.email)}</small></div>${links
    .map(
      ([route, glyph, label, count]) =>
        `<a href="#/${route}">${icon(glyph)}<span>${label}</span>${count ? `<small class="nav-badge">${count > 99 ? '99+' : count}</small>` : ''}</a>`,
    )
    .join(
      '',
    )}<div class="account-menu-divider"></div><button type="button" data-action="theme">${icon(theme === 'dark' ? 'sun' : 'moon')}<span>${theme === 'dark' ? 'Light theme' : 'Dark theme'}</span></button><button type="button" data-action="logout">${icon('logout')}<span>Sign out</span></button></div></details>`;
}
