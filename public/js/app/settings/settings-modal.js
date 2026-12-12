(function () {
  'use strict';

  const root = window.BananzaApp = window.BananzaApp || {};
  const settingsRoot = root.settings = root.settings || {};

  function objectOrDefault(value) {
    return value && typeof value === 'object' ? value : {};
  }

  function createSettingsModal(options = {}) {
    const opts = objectOrDefault(options);
    const doc = opts.document || document;
    const win = opts.window || window;
    const dom = objectOrDefault(opts.dom);
    const ui = objectOrDefault(opts.ui);
    const weather = objectOrDefault(opts.weather);
    const maps = objectOrDefault(opts.maps);
    const notifications = objectOrDefault(opts.notifications);
    const sound = objectOrDefault(opts.sound);
    const modals = objectOrDefault(opts.modals);
    const api = typeof opts.api === 'function' ? opts.api : null;
    const i18nHelpers = objectOrDefault(opts.i18nHelpers);
    const getCurrentUser = typeof opts.getCurrentUser === 'function' ? opts.getCurrentUser : () => null;
    const actions = objectOrDefault(opts.actions);
    const tx = typeof i18nHelpers.tx === 'function'
      ? i18nHelpers.tx
      : (text, params = {}) => {
        let value = win.BananzaI18n?.text ? win.BananzaI18n.text(text, params) : (win.BananzaI18n?.t ? win.BananzaI18n.t(text, params) : String(text == null ? '' : text));
        Object.entries(params || {}).forEach(([key, paramValue]) => {
          value = value.replace(new RegExp(`\\{${key}\\}`, 'g'), String(paramValue ?? ''));
        });
        return value;
      };
    const copyTextToClipboard = typeof actions.copyTextToClipboard === 'function'
      ? actions.copyTextToClipboard
      : async (text) => {
        const value = String(text || '');
        if (!value) return false;
        try {
          if (win.navigator?.clipboard?.writeText) {
            await win.navigator.clipboard.writeText(value);
            return true;
          }
        } catch (e) {}
        const area = doc.createElement('textarea');
        area.value = value;
        area.setAttribute('readonly', 'readonly');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        doc.body.appendChild(area);
        area.focus();
        area.select();
        let ok = false;
        try { ok = doc.execCommand('copy'); } catch (e) {}
        area.remove();
        return ok;
      };
    let apiTokenModalObserver = null;

    function $(selector, rootEl = doc) {
      if (typeof dom.$ === 'function') return dom.$(selector, rootEl);
      return rootEl?.querySelector?.(selector) || null;
    }

    function byId(id) {
      return doc.getElementById(id);
    }

    function openModal(id, optionsForOpen = {}) {
      if (typeof modals.open === 'function') return modals.open(id, optionsForOpen);
      return actions.openModal?.(id, optionsForOpen);
    }

    function getTopModal() {
      if (typeof modals.getTop === 'function') return modals.getTop();
      return actions.getTopModal?.() || null;
    }

    function setApiTokenStatus(message, type = '') {
      const el = byId('apiTokenStatus');
      if (!el) return;
      el.textContent = message ? tx(message) : '';
      el.classList.toggle('is-error', type === 'error');
      el.classList.toggle('is-success', type === 'success');
      el.classList.toggle('is-pending', type === 'pending');
    }

    function clearApiTokenResult() {
      const output = byId('apiTokenOutput');
      const copyBtn = byId('apiTokenCopyBtn');
      if (output) output.value = '';
      if (copyBtn) copyBtn.disabled = true;
      setApiTokenStatus('');
    }

    function syncApiTokenLifetimeControls() {
      const never = !!byId('apiTokenNeverExpires')?.checked;
      const preset = byId('apiTokenLifetimePreset');
      const customRow = byId('apiTokenCustomLifetime');
      const custom = preset?.value === 'custom';
      if (preset) preset.disabled = never;
      customRow?.classList.toggle('hidden', never || !custom);
      ['apiTokenCustomAmount', 'apiTokenCustomUnit'].forEach((id) => {
        const el = byId(id);
        if (el) el.disabled = never || !custom;
      });
    }

    function apiTokenLifetimePayload() {
      if (byId('apiTokenNeverExpires')?.checked) return { neverExpires: true };
      const preset = byId('apiTokenLifetimePreset')?.value || '2592000';
      if (preset !== 'custom') return { expiresInSeconds: Number(preset) };
      const amount = Number(byId('apiTokenCustomAmount')?.value || 0);
      const unit = byId('apiTokenCustomUnit')?.value || 'days';
      const multipliers = { minutes: 60, hours: 3600, days: 86400 };
      return { expiresInSeconds: Math.floor(amount * (multipliers[unit] || 86400)) };
    }

    function formatApiTokenExpiry(data) {
      if (data?.never_expires) return 'Token generated. It never expires.';
      const date = data?.expires_at ? new Date(data.expires_at) : null;
      if (date && Number.isFinite(date.getTime())) {
        return tx('Token generated. Expires at {time}', { time: date.toLocaleString() });
      }
      return 'Token generated.';
    }

    async function generateApiToken() {
      const btn = byId('apiTokenGenerateBtn');
      const output = byId('apiTokenOutput');
      const copyBtn = byId('apiTokenCopyBtn');
      if (!api) {
        setApiTokenStatus('Could not generate token', 'error');
        return;
      }
      if (btn) btn.disabled = true;
      if (output) output.value = '';
      if (copyBtn) copyBtn.disabled = true;
      setApiTokenStatus('Generating token...', 'pending');
      try {
        const data = await api('/api/auth/tokens', {
          method: 'POST',
          body: apiTokenLifetimePayload(),
        });
        if (output) output.value = data?.token || '';
        if (copyBtn) copyBtn.disabled = !data?.token;
        setApiTokenStatus(formatApiTokenExpiry(data), 'success');
      } catch (error) {
        setApiTokenStatus(error?.message || 'Could not generate token', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function copyGeneratedApiToken() {
      const output = byId('apiTokenOutput');
      const copied = await copyTextToClipboard(output?.value || '');
      setApiTokenStatus(copied ? 'Token copied' : 'Could not copy token', copied ? 'success' : 'error');
    }

    function observeApiTokenModalClose() {
      const modal = byId('apiTokensModal');
      if (!modal || apiTokenModalObserver || typeof win.MutationObserver !== 'function') return;
      apiTokenModalObserver = new win.MutationObserver(() => {
        if (modal.classList.contains('hidden')) clearApiTokenResult();
      });
      apiTokenModalObserver.observe(modal, { attributes: true, attributeFilter: ['class'] });
    }

    function openSettingsModal(opener = byId('settingsBtn')) {
      openModal('settingsModal', { replaceStack: true, opener });
      const currentUser = getCurrentUser() || {};
      const adminItem = byId('settingsAdminPanel');
      if (currentUser.is_admin) adminItem?.classList.remove('hidden');
      else adminItem?.classList.add('hidden');
      const backupItem = byId('settingsBackupPanel');
      if (currentUser.is_admin) backupItem?.classList.remove('hidden');
      else backupItem?.classList.add('hidden');
      const mapsItem = byId('settingsMapsPanel');
      if (currentUser.is_admin) mapsItem?.classList.remove('hidden');
      else mapsItem?.classList.add('hidden');
      const aiBotsItem = byId('settingsAiBotsPanel');
      if (currentUser.is_admin) aiBotsItem?.classList.remove('hidden');
      else aiBotsItem?.classList.add('hidden');
      const yandexAiItem = byId('settingsYandexAiPanel');
      if (currentUser.is_admin) yandexAiItem?.classList.remove('hidden');
      else yandexAiItem?.classList.add('hidden');
      const deepseekAiItem = byId('settingsDeepSeekAiPanel');
      if (currentUser.is_admin) deepseekAiItem?.classList.remove('hidden');
      else deepseekAiItem?.classList.add('hidden');
      const qwenAiItem = byId('settingsQwenAiPanel');
      if (currentUser.is_admin) qwenAiItem?.classList.remove('hidden');
      else qwenAiItem?.classList.add('hidden');
      const grokAiItem = byId('settingsGrokAiPanel');
      if (currentUser.is_admin) grokAiItem?.classList.remove('hidden');
      else grokAiItem?.classList.add('hidden');
      const aiInitiativesItem = byId('settingsAiInitiativesPanel');
      if (currentUser.is_admin) aiInitiativesItem?.classList.remove('hidden');
      else aiInitiativesItem?.classList.add('hidden');
      ui.syncSimplePreferenceToggles?.();
      ui.applyScreenRotationPreference?.({ showStatus: !ui.getScreenRotationAllowed?.(), reason: 'settings-open' }).catch(() => {});
      ui.syncLanguageSettingsButton?.();
      win.BananzaVoiceHooks?.onSettingsOpened?.({ currentUser });
      win.BananzaVideoNoteAdminHooks?.onSettingsOpened?.({ currentUser });
      win.BananzaCallHooks?.onSettingsOpened?.({ currentUser });
    }

    function showPrivacyPreferences(data) {
      if (byId('privacyOnline')) byId('privacyOnline').value = data.online_visibility;
      if (byId('privacyLastSeen')) byId('privacyLastSeen').value = data.last_seen_visibility;
    }
    async function openPrivacyModal() {
      openModal('privacySettingsModal');
      byId('privacySave').disabled = true;
      byId('privacyStatus').textContent = tx('Loading...');
      try {
        showPrivacyPreferences(await api('/api/privacy'));
        byId('privacyStatus').textContent = '';
        byId('privacySave').disabled = false;
      } catch (e) { byId('privacyStatus').textContent = tx('Could not load privacy settings'); }
    }
    async function savePrivacy() {
      byId('privacySave').disabled = true;
      try {
        const data = await api('/api/privacy', { method: 'PUT', body: {
          online_visibility: byId('privacyOnline').value, last_seen_visibility: byId('privacyLastSeen').value,
        } });
        showPrivacyPreferences(data);
        byId('privacyStatus').textContent = tx('Saved');
      } catch (e) { byId('privacyStatus').textContent = tx('Could not save privacy settings'); }
      finally { byId('privacySave').disabled = false; }
    }

    function openApiTokensModal() {
      openModal('apiTokensModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      clearApiTokenResult();
      syncApiTokenLifetimeControls();
    }

    function escapeHtml(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function setDevicesStatus(message, type = '') {
      const el = byId('devicesStatus');
      if (!el) return;
      el.textContent = message || '';
      el.classList.toggle('is-error', type === 'error');
      el.classList.toggle('is-success', type === 'success');
      el.classList.toggle('is-pending', type === 'pending');
    }

    // Server timestamps are SQLite UTC strings ("YYYY-MM-DD HH:MM:SS").
    function formatSessionTime(value) {
      if (!value) return '';
      const text = String(value);
      const iso = /[zZ]$|[+-]\d\d:?\d\d$/.test(text) ? text : `${text.replace(' ', 'T')}Z`;
      const date = new Date(iso);
      return Number.isFinite(date.getTime()) ? date.toLocaleString() : '';
    }

    function sessionTitle(session) {
      if (session.kind === 'api') return session.label || tx('API tokens');
      if (session.kind === 'android' && !session.os) return tx('Android app');
      const parts = [session.browser, session.os].filter(Boolean);
      return parts.length ? parts.join(' · ') : tx('Unknown device');
    }

    function renderSessionItem(session) {
      const meta = [];
      if (session.last_seen_at) meta.push(tx('Last active {time}', { time: formatSessionTime(session.last_seen_at) }));
      if (session.kind === 'api') {
        meta.push(session.expires_at
          ? tx('Expires {time}', { time: formatSessionTime(session.expires_at) })
          : tx('Never expires'));
      } else if (session.created_at) {
        meta.push(tx('Signed in {time}', { time: formatSessionTime(session.created_at) }));
      }
      if (session.ip) meta.push(tx('IP {ip}', { ip: session.ip }));
      const actionLabel = session.current
        ? tx('Sign out')
        : (session.kind === 'api' ? tx('Revoke token') : tx('End session'));
      const badge = session.current
        ? `<span class="devices-item-badge">${escapeHtml(tx('This device'))}</span>`
        : '';
      return `
        <div class="devices-item${session.current ? ' is-current' : ''}" data-session-id="${escapeHtml(session.id)}">
          <div class="devices-item-main">
            <div class="devices-item-title">${escapeHtml(sessionTitle(session))}${badge}</div>
            <div class="devices-item-meta">${escapeHtml(meta.join(' · '))}</div>
          </div>
          <button type="button" class="devices-item-action" data-session-action="revoke" data-session-id="${escapeHtml(session.id)}" data-session-kind="${escapeHtml(session.kind)}" data-session-current="${session.current ? '1' : '0'}">${escapeHtml(actionLabel)}</button>
        </div>`;
    }

    function renderDevices(data, { loading = false } = {}) {
      const sessionList = byId('devicesSessionList');
      const apiList = byId('devicesApiTokenList');
      const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
      const apiTokens = Array.isArray(data?.api_tokens) ? data.api_tokens : [];
      if (sessionList) {
        sessionList.innerHTML = sessions.length || loading
          ? sessions.map(renderSessionItem).join('')
          : `<div class="devices-empty">${escapeHtml(tx('Unknown device'))}</div>`;
      }
      if (apiList) {
        apiList.innerHTML = apiTokens.length || loading
          ? apiTokens.map(renderSessionItem).join('')
          : `<div class="devices-empty">${escapeHtml(tx('No active API tokens'))}</div>`;
      }
      const revokeOthers = byId('devicesRevokeOthersBtn');
      if (revokeOthers) revokeOthers.disabled = loading || (!sessions.some((session) => !session.current) && !apiTokens.length);
    }

    async function loadDevices() {
      if (!api) return;
      setDevicesStatus(tx('Loading devices...'), 'pending');
      try {
        const data = await api('/api/auth/sessions');
        if (!data) return;
        renderDevices(data);
        setDevicesStatus('');
      } catch (error) {
        setDevicesStatus(error?.message || tx('Could not load devices'), 'error');
      }
    }

    async function confirmAction(message) {
      if (win.BananzaDialogs?.confirm) return win.BananzaDialogs.confirm(message);
      return typeof win.confirm === 'function' ? win.confirm(message) : true;
    }

    function signOutLocally() {
      if (typeof actions.logout === 'function') actions.logout({ notifyServer: false });
      else win.location.href = '/login.html';
    }

    async function revokeDeviceSession(button) {
      const sessionId = button?.dataset?.sessionId;
      if (!sessionId || !api) return;
      const isCurrent = button.dataset.sessionCurrent === '1';
      const isApi = button.dataset.sessionKind === 'api';
      const question = isApi
        ? tx('Revoke this API token? Clients using it will lose access.')
        : tx('End this session? The device will be signed out.');
      if (!(await confirmAction(question))) return;
      button.disabled = true;
      try {
        await api(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
        if (isCurrent) {
          signOutLocally();
          return;
        }
        await loadDevices();
        setDevicesStatus(tx('Session ended'), 'success');
      } catch (error) {
        button.disabled = false;
        setDevicesStatus(error?.message || tx('Could not end session'), 'error');
      }
    }

    async function revokeOtherSessions() {
      if (!api) return;
      if (!(await confirmAction(tx('End all other sessions? Those devices will be signed out.')))) return;
      const button = byId('devicesRevokeOthersBtn');
      if (button) button.disabled = true;
      try {
        const data = await api('/api/auth/sessions/revoke-others', { method: 'POST' });
        if (data?.current_revoked) {
          signOutLocally();
          return;
        }
        await loadDevices();
        setDevicesStatus(tx('Other sessions ended: {count}', { count: Number(data?.revoked || 0) }), 'success');
      } catch (error) {
        if (button) button.disabled = false;
        setDevicesStatus(error?.message || tx('Could not end session'), 'error');
      }
    }

    function openDevicesModal() {
      openModal('devicesModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      renderDevices({ sessions: [], api_tokens: [] }, { loading: true });
      loadDevices();
    }

    function openLanguageSettingsModal() {
      openModal('languageSettingsModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      ui.renderLanguagePicker?.();
      ui.setLanguageStatus?.('');
    }

    function openThemeSettingsModal() {
      openModal('themeSettingsModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      ui.renderThemePicker?.();
      ui.setThemeStatus?.('');
      ui.renderVisualModePicker?.();
      ui.setVisualModeStatus?.('');
    }

    function openVisualModeSettingsModal() {
      openThemeSettingsModal();
    }

    function openPollStyleSettingsModal() {
      ui.syncPollComposerStyleUi?.();
      openModal('pollStyleSettingsModal', {
        replaceStack: false,
        opener: byId('pollComposerStyleBtn'),
      });
      ui.renderPollStylePicker?.();
      ui.setPollStyleStatus?.('Applies to this poll only');
    }

    function openAnimationSettingsModal() {
      openModal('animationSettingsModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      ui.renderModalAnimationOptions?.();
      ui.renderModalAnimationSpeedControl?.();
      ui.setModalAnimationStatus?.('');
    }

    function openMobileFontSettingsModal() {
      openModal('mobileFontSettingsModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      ui.renderMobileFontSizeControl?.();
      ui.setMobileFontSizeStatus?.('');
    }

    function openWeatherSettingsModal() {
      openModal('weatherSettingsModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      weather.renderWeatherSettingsForm?.();
      if (!weather.isWeatherSettingsLoaded?.()) weather.loadWeatherSettings?.().then(weather.renderWeatherSettingsForm);
    }

    function openMapSettingsModal() {
      openModal('mapSettingsModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      maps.renderMapSettingsForm?.();
      if (!maps.isLoaded?.()) {
        const loadMaps = maps.loadMapSettings || maps.loadSettings;
        loadMaps?.call(maps).then(maps.renderMapSettingsForm).catch(() => {});
      }
    }

    function openNotificationSettingsModal() {
      openModal('notificationSettingsModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      notifications.renderNotificationSettingsForm?.();
      notifications.setNotificationStatus?.('');
      if (!notifications.isLoaded?.()) {
        notifications.loadNotificationSettings?.().catch(() => {});
      } else {
        notifications.refreshPushDeviceState?.().catch(() => {});
      }
    }

    function openSoundSettingsModal() {
      openModal('soundSettingsModal', { replaceStack: getTopModal()?.id !== 'settingsModal' });
      sound.renderSoundSettingsForm?.();
      sound.setSoundStatus?.('');
      if (!sound.isLoaded?.()) sound.loadSoundSettings?.().catch(() => {});
    }

    function resetManagedModalScroll(modalId) {
      const modal = typeof modalId === 'string' ? byId(modalId) : modalId;
      const body = modal?.querySelector('.modal-body');
      if (!body) return;
      win.requestAnimationFrame(() => {
        body.scrollTop = 0;
      });
    }

    let contactUser = null, contactBlocked = false;
    function syncContactAvailability() {
      const chat = actions.getCurrentChat?.();
      const unavailable = Boolean(chat?.contact_unavailable);
      byId('contactUnavailableNotice')?.classList.toggle('hidden', !unavailable);
      const inputArea = doc.querySelector('.input-area');
      if (inputArea) inputArea.inert = unavailable;
    }
    async function openPersonalContact(user) {
      if (!user?.id || Number(user.id) === Number(getCurrentUser()?.id)) return;
      contactUser = user;
      byId('personalContactName').textContent = user.display_name || user.username || '';
      byId('personalContactAction').disabled = true;
      byId('personalContactStatus').textContent = '';
      modals.open?.('personalContactModal');
      try {
        const result = await api(`/api/blocks/${user.id}`);
        if (contactUser !== user) return;
        contactBlocked = result.blocked_by_me;
        byId('personalContactAction').textContent = tx(contactBlocked ? 'Unblock user' : 'Block user');
        byId('personalContactAction').disabled = false;
      } catch (error) { byId('personalContactStatus').textContent = tx(error.message || 'Action failed'); }
    }
    async function changePersonalContact() {
      if (!contactUser || byId('personalContactAction').disabled) return;
      byId('personalContactAction').disabled = true;
      try {
        const result = await api(`/api/blocks/${contactUser.id}`, { method: contactBlocked ? 'DELETE' : 'PUT' });
        contactBlocked = result.blocked_by_me;
        byId('personalContactAction').textContent = tx(contactBlocked ? 'Unblock user' : 'Block user');
        byId('personalContactStatus').textContent = tx(contactBlocked ? 'User blocked' : 'User unblocked');
        await actions.refreshChats?.();
        syncContactAvailability();
      } catch (error) { byId('personalContactStatus').textContent = tx(error.message || 'Action failed'); }
      finally { byId('personalContactAction').disabled = false; }
    }
    async function loadBlockedUsers() {
      const list = byId('blockedUsersList');
      try {
        const result = await api('/api/blocks');
        list.replaceChildren();
        for (const user of result.users || []) {
          const row = doc.createElement('div');row.className = 'settings-item';
          const name = doc.createElement('span');name.textContent = user.display_name || user.username;
          const button = doc.createElement('button');button.type = 'button';button.textContent = tx('Unblock user');
          button.dataset.blockedUserId = user.id;
          button.addEventListener('click', async () => {
            button.disabled = true;
            try {
              await api(`/api/blocks/${user.id}`, { method: 'DELETE' });
              await loadBlockedUsers();await actions.refreshChats?.();syncContactAvailability();
            } catch (error) { byId('blockedUsersStatus').textContent = tx(error.message || 'Action failed');button.disabled = false; }
          });
          row.append(name,button);list.append(row);
        }
        byId('blockedUsersStatus').textContent = result.users?.length ? '' : tx('No blocked users');
      } catch (error) { byId('blockedUsersStatus').textContent = tx(error.message || 'Action failed'); }
    }
    async function openBlockedUsers() {
      modals.open?.('blockedUsersModal');await loadBlockedUsers();
    }

    function bindEvents({ bindTouchSafeButtonActivation, animateChatHeaderActionButton } = {}) {
      const bindTouchSafe = typeof bindTouchSafeButtonActivation === 'function'
        ? bindTouchSafeButtonActivation
        : (button, onActivate) => button?.addEventListener('click', onActivate);

      bindTouchSafe(byId('settingsBtn'), () => {
        const button = byId('settingsBtn');
        if (doc.documentElement.dataset.visualMode === 'glass') animateChatHeaderActionButton?.(button);
        openSettingsModal(button);
      });
      byId('settingsThemePanel')?.addEventListener('click', openThemeSettingsModal);
      byId('settingsAnimationPanel')?.addEventListener('click', openAnimationSettingsModal);
      byId('settingsMobileFontPanel')?.addEventListener('click', openMobileFontSettingsModal);
      byId('settingsWeatherPanel')?.addEventListener('click', openWeatherSettingsModal);
      byId('settingsMapsPanel')?.addEventListener('click', openMapSettingsModal);
      byId('settingsNotificationsPanel')?.addEventListener('click', openNotificationSettingsModal);
      byId('settingsSoundsPanel')?.addEventListener('click', openSoundSettingsModal);
      byId('settingsLanguagePanel')?.addEventListener('click', openLanguageSettingsModal);
      byId('settingsApiTokensPanel')?.addEventListener('click', openApiTokensModal);
      byId('settingsBlockedUsersPanel')?.addEventListener('click', openBlockedUsers);
      byId('personalContactAction')?.addEventListener('click', changePersonalContact);
      byId('chatPersonalBlockBtn')?.addEventListener('click', () => openPersonalContact(actions.getCurrentChat?.()?.private_user));
      win.addEventListener('bananza:blocks-updated', () => {
        if (!byId('blockedUsersModal')?.classList.contains('hidden')) loadBlockedUsers();
        if (contactUser && !byId('personalContactModal')?.classList.contains('hidden')) openPersonalContact(contactUser);
      });
      byId('settingsPrivacyPanel')?.addEventListener('click', openPrivacyModal);
      byId('privacySave')?.addEventListener('click', savePrivacy);
      win.addEventListener('bananza:privacy-updated', e => { if (!byId('privacySettingsModal')?.classList.contains('hidden')) showPrivacyPreferences(e.detail); });
      byId('settingsDevicesPanel')?.addEventListener('click', openDevicesModal);
      byId('devicesRevokeOthersBtn')?.addEventListener('click', revokeOtherSessions);
      ['devicesSessionList', 'devicesApiTokenList'].forEach((id) => {
        byId(id)?.addEventListener('click', (event) => {
          const button = event.target?.closest?.('[data-session-action="revoke"]');
          if (button) revokeDeviceSession(button);
        });
      });
      byId('apiTokenLifetimePreset')?.addEventListener('change', () => {
        clearApiTokenResult();
        syncApiTokenLifetimeControls();
      });
      byId('apiTokenNeverExpires')?.addEventListener('change', () => {
        clearApiTokenResult();
        syncApiTokenLifetimeControls();
      });
      byId('apiTokenCustomAmount')?.addEventListener('input', clearApiTokenResult);
      byId('apiTokenCustomUnit')?.addEventListener('change', clearApiTokenResult);
      byId('apiTokenGenerateBtn')?.addEventListener('click', generateApiToken);
      byId('apiTokenCopyBtn')?.addEventListener('click', copyGeneratedApiToken);
      observeApiTokenModalClose();

      byId('settingsSendEnter')?.addEventListener('change', (e) => {
        ui.setSendByEnter?.(e.target.checked);
      });
      byId('settingsMicrophoneMode')?.addEventListener('change', (e) => {
        ui.setMicrophoneMode?.(e.target.checked ? 'voice_message' : 'dictation');
      });
      byId('settingsScrollRestore')?.addEventListener('change', (e) => {
        ui.setScrollRestoreMode?.(e.target.checked ? 'restore' : 'bottom');
      });
      byId('settingsOpenLastChat')?.addEventListener('change', (e) => {
        ui.setOpenLastChatOnReload?.(e.target.checked);
      });
      byId('settingsScreenRotationAllowed')?.addEventListener('change', (e) => {
        ui.setScreenRotationAllowed?.(e.target.checked, { showStatus: true }).catch(() => {});
      });

      byId('settingsThemePicker')?.addEventListener('click', (e) => {
        const card = e.target.closest('.theme-card');
        if (!card) return;
        ui.selectUiTheme?.(card.dataset.theme);
      });
      byId('settingsVisualModePicker')?.addEventListener('click', (e) => {
        const card = e.target.closest('[data-visual-mode-option]');
        if (!card) return;
        ui.selectVisualMode?.(card.dataset.visualModeOption);
      });
      byId('settingsPollStylePicker')?.addEventListener('click', (e) => {
        const card = e.target.closest('[data-poll-style-option]');
        if (!card) return;
        ui.selectPollStyle?.(card.dataset.pollStyleOption);
      });
      byId('settingsLanguagePicker')?.addEventListener('click', (e) => {
        const card = e.target.closest('[data-language-option]');
        if (!card) return;
        ui.selectUiLanguage?.(card.dataset.languageOption);
      });
      byId('settingsAnimationOptions')?.addEventListener('click', (e) => {
        const card = e.target.closest('[data-modal-animation-style]');
        if (!card) return;
        ui.selectModalAnimation?.(card.dataset.modalAnimationStyle);
      });
      byId('settingsAnimationSpeed')?.addEventListener('input', (e) => {
        ui.updateModalAnimationSpeed?.(e.target.value, { immediate: false });
      });
      byId('settingsAnimationSpeed')?.addEventListener('change', (e) => {
        ui.updateModalAnimationSpeed?.(e.target.value, { immediate: true });
      });
      byId('settingsAnimationSpeed')?.addEventListener('blur', (e) => {
        ui.updateModalAnimationSpeed?.(e.target.value, { immediate: true });
      });
      byId('settingsMobileFontSize')?.addEventListener('input', (e) => {
        ui.updateMobileFontSize?.(e.target.value, { immediate: false });
      });
      byId('settingsMobileFontSize')?.addEventListener('change', (e) => {
        ui.updateMobileFontSize?.(e.target.value, { immediate: true });
      });
      byId('settingsMobileFontSize')?.addEventListener('blur', (e) => {
        ui.updateMobileFontSize?.(e.target.value, { immediate: true });
      });
    }

    return {
      openSettingsModal,
      openLanguageSettingsModal,
      openThemeSettingsModal,
      openVisualModeSettingsModal,
      openPollStyleSettingsModal,
      openAnimationSettingsModal,
      openMobileFontSettingsModal,
      openApiTokensModal,
      openDevicesModal,
      openPrivacyModal,
      openPersonalContact, changePersonalContact, openBlockedUsers, syncContactAvailability,
      openWeatherSettingsModal,
      openMapSettingsModal,
      openNotificationSettingsModal,
      openSoundSettingsModal,
      resetManagedModalScroll,
      bindEvents,
    };
  }

  settingsRoot.modal = {
    createSettingsModal,
  };
})();
