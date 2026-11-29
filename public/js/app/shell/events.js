(function () {
  const root = window.BananzaApp = window.BananzaApp || {};
  const shellRoot = root.shell = root.shell || {};

  function bindActionHints(doc = document) {
    if (doc.__bananzaActionHints) return;
    doc.__bananzaActionHints = true;
    const win = doc.defaultView;
    const selector = '.sidebar-quick-action, #sidebarActionsToggle, .chat-actions-capsule button';
    const tooltip = doc.createElement('div');
    tooltip.id = 'actionHintTooltip';
    tooltip.className = 'action-hint-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    tooltip.setAttribute('data-i18n-skip', '');
    tooltip.hidden = true;
    doc.body.appendChild(tooltip);
    let active = null;
    let hold = null;
    let blocked = null;
    let timer = 0;
    let dismissTimer = 0;
    let internalCancel = false;
    const buttonOf = target => target?.closest?.(selector);
    const translate = text => win.BananzaI18n?.text?.(text) || text;
    const available = button => button?.isConnected && !button.hidden
      && !button.closest('[inert], [aria-hidden="true"]')
      && win.getComputedStyle(button).display !== 'none'
      && win.getComputedStyle(button).visibility !== 'hidden';

    function prepare(button) {
      if (!button?.matches?.(selector)) return;
      // Preserve feature-specific titles, but avoid duplicate native tooltips.
      if (button.title) button.dataset.actionHint = button.title;
      button.removeAttribute('data-i18n-title');
      button.removeAttribute('title');
    }
    function hide() {
      win.clearTimeout(timer);
      win.clearTimeout(dismissTimer);
      if (active) {
        const ids = (active.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== tooltip.id);
        if (ids.length) active.setAttribute('aria-describedby', ids.join(' '));
        else active.removeAttribute('aria-describedby');
      }
      active = null;
      tooltip.hidden = true;
    }
    function label(button) {
      const expanded = button.getAttribute('aria-expanded') === 'true';
      if (button.id === 'sidebarActionsToggle') return translate(expanded ? 'Hide sidebar actions' : 'Show sidebar actions');
      if (button.id === 'chatInfoBtn') return translate(expanded ? 'Hide chat actions' : 'Show chat actions');
      return translate(button.dataset.actionHint || button.getAttribute('aria-label') || '');
    }
    function position() {
      if (!available(active)) { hide(); return; }
      tooltip.textContent = label(active);
      const rect = active.getBoundingClientRect();
      const hint = tooltip.getBoundingClientRect();
      const viewport = win.visualViewport;
      const left = viewport?.offsetLeft || 0;
      const top = viewport?.offsetTop || 0;
      const width = viewport?.width || win.innerWidth;
      const height = viewport?.height || win.innerHeight;
      tooltip.style.left = `${Math.max(left + 8, Math.min(rect.left + (rect.width - hint.width) / 2, left + width - hint.width - 8))}px`;
      tooltip.style.top = `${Math.max(top + 8, rect.bottom + hint.height + 8 <= top + height ? rect.bottom + 8 : rect.top - hint.height - 8)}px`;
    }
    function show(button) {
      hide();
      if (!available(button)) return;
      prepare(button);
      active = button;
      tooltip.textContent = label(button);
      if (!tooltip.textContent) { hide(); return; }
      const ids = new Set((button.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
      ids.add(tooltip.id);
      button.setAttribute('aria-describedby', Array.from(ids).join(' '));
      tooltip.hidden = false;
      position();
    }
    function cancelButtonGesture(button) {
      // Existing touch-safe actions fire on pointerup/touchend, before click.
      internalCancel = true;
      button.dispatchEvent(new win.Event('pointercancel', { bubbles: true }));
      button.dispatchEvent(new win.Event('touchcancel', { bubbles: true }));
      internalCancel = false;
    }
    function start(event, point, touch) {
      hide();
      hold = null;
      blocked = null;
      const button = buttonOf(event.target);
      if (!touch || !available(button)) return;
      hold = { button, x: point.clientX, y: point.clientY };
      timer = win.setTimeout(() => {
        if (!hold || !available(button)) return;
        blocked = button;
        cancelButtonGesture(button);
        show(button);
      }, 500);
    }
    function move(point) {
      if (!hold || Math.hypot(point.clientX - hold.x, point.clientY - hold.y) <= 10) return;
      blocked = hold.button;
      cancelButtonGesture(hold.button);
      hold = null;
      hide();
    }
    function release(event) {
      win.clearTimeout(timer);
      hold = null;
      if (!blocked) return;
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
      win.clearTimeout(dismissTimer);
      dismissTimer = win.setTimeout(hide, 1800);
    }
    function cancel() {
      if (internalCancel) return;
      hold = null;
      hide();
    }
    doc.addEventListener('pointerover', event => {
      if (event.pointerType !== 'mouse' || hold) return;
      const button = buttonOf(event.target);
      if (!button || button.contains(event.relatedTarget)) return;
      hide();
      timer = win.setTimeout(() => show(button), 400);
    }, true);
    doc.addEventListener('pointerout', event => {
      const button = buttonOf(event.target);
      if (event.pointerType === 'mouse' && button && !button.contains(event.relatedTarget)) hide();
    }, true);
    doc.addEventListener('pointerdown', event => start(event, event, event.pointerType !== 'mouse' && event.isPrimary !== false), true);
    doc.addEventListener('pointermove', event => move(event), true);
    doc.addEventListener('pointerup', release, { capture: true, passive: false });
    doc.addEventListener('pointercancel', cancel, true);
    if (!win.PointerEvent) {
      doc.addEventListener('touchstart', event => start(event, event.touches[0], event.touches.length === 1), { capture: true, passive: true });
      doc.addEventListener('touchmove', event => { if (event.touches[0]) move(event.touches[0]); }, { capture: true, passive: true });
    }
    doc.addEventListener('touchend', release, { capture: true, passive: false });
    doc.addEventListener('touchcancel', cancel, true);
    doc.addEventListener('click', event => {
      if (blocked && buttonOf(event.target) === blocked) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      hide();
    }, true);
    doc.addEventListener('contextmenu', event => {
      if (hold && buttonOf(event.target) === hold.button || blocked && buttonOf(event.target) === blocked) event.preventDefault();
    }, true);
    doc.addEventListener('focusin', event => {
      const button = buttonOf(event.target);
      if (button?.matches(':focus-visible') && !hold) show(button);
    });
    doc.addEventListener('focusout', () => { if (!hold) hide(); });
    doc.addEventListener('keydown', () => { blocked = null; cancel(); }, true);
    doc.addEventListener('scroll', cancel, true);
    win.addEventListener('resize', cancel);
    win.addEventListener('blur', cancel);
    win.visualViewport?.addEventListener('resize', cancel);
    win.visualViewport?.addEventListener('scroll', cancel);
    win.addEventListener('bananza:languagechange', () => { if (active) position(); });
    doc.querySelectorAll(selector).forEach(prepare);
    const observer = new win.MutationObserver(records => {
      records.forEach(record => {
        if (record.type === 'childList') {
          record.addedNodes.forEach(node => {
            prepare(node);
            node.querySelectorAll?.(selector).forEach(prepare);
          });
        } else if (record.attributeName === 'title') prepare(record.target);
      });
      if (active) position();
    });
    doc.querySelectorAll('.sidebar-header, .chat-actions-capsule').forEach(container => observer.observe(container, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['title', 'aria-label', 'aria-expanded', 'aria-hidden', 'hidden', 'class', 'inert'],
    }));
  }
  function bindSidebarActions(doc = document) {
    const toggle = doc.getElementById('sidebarActionsToggle');
    const header = toggle?.closest('.sidebar-header');
    if (!header || toggle.__sidebarActionsBound) return;
    toggle.__sidebarActionsBound = true;
    const buttons = Array.from(header.querySelectorAll('.sidebar-quick-action'));
    const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
    function setOpen(open) {
      if (header.classList.contains('is-selecting-chats')) open = false;
      if (!open && buttons.includes(doc.activeElement)) toggle.focus({ preventScroll: true });
      toggle.setAttribute('aria-expanded', String(open));
      header.classList.toggle('sidebar-actions-open', open);
      buttons.forEach(button => {
        button.tabIndex = open ? 0 : -1;
        button.setAttribute('aria-hidden', String(!open));
      });
    }
    toggle.addEventListener('click', event => {
      setOpen(!isOpen());
      if (isOpen() && event.detail === 0) buttons[0]?.focus({ preventScroll: true });
    });
    header.addEventListener('keydown', event => {
      const index = buttons.indexOf(doc.activeElement);
      if (doc.activeElement !== toggle && index < 0) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        setOpen(true);
        const items = [...buttons, toggle];
        const current = index < 0 ? buttons.length : index;
        items[(current + (event.key === 'ArrowLeft' ? -1 : 1) + items.length) % items.length].focus({ preventScroll: true });
      }
    });
    // Close before the action runs, so modal focus returns to the visible toggle.
    buttons.forEach(button => button.addEventListener('click', () => setOpen(false), true));
    doc.addEventListener('pointerdown', event => {
      if (isOpen() && !header.contains(event.target)) setOpen(false);
    }, true);
    doc.addEventListener('focusin', event => {
      if (isOpen() && !header.contains(event.target)) setOpen(false);
    });
    doc.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !isOpen()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      toggle.focus({ preventScroll: true });
    }, true);
    // Selection replaces the entire header; never reopen stale actions afterwards.
    new MutationObserver(() => {
      if (isOpen() && header.classList.contains('is-selecting-chats')) setOpen(false);
    }).observe(header, { attributes: true, attributeFilter: ['class'] });
    setOpen(false);
  }

  const PROFILE_STATUS_OPTIONS = [
    { key: '', label: 'No status' },
    { key: 'available', label: 'Available' },
    { key: 'busy', label: 'Busy' },
    { key: 'dnd', label: 'Do not disturb' },
    { key: 'away', label: 'Away' },
    { key: 'working', label: 'Working' },
    { key: 'resting', label: 'Resting' },
    { key: 'custom', label: 'Custom status' },
  ];

  function createProfileStatusEditor(options = {}) {
    const $ = typeof options.$ === 'function' ? options.$ : (selector) => document.querySelector(selector);
    const esc = typeof options.esc === 'function' ? options.esc : (value) => String(value ?? '');
    const t = typeof options.t === 'function' ? options.t : (value) => value;
    const getCurrentUser = typeof options.getCurrentUser === 'function' ? options.getCurrentUser : () => null;
    const setProfileStatus = typeof options.setProfileStatus === 'function' ? options.setProfileStatus : () => {};
    let bound = false;

    function normalizeText(value) { return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 48); }
    function normalizeKey(value) {
      const key = String(value || '').trim().toLowerCase();
      return PROFILE_STATUS_OPTIONS.some((option) => option.key === key) ? key : '';
    }
    function label(user) {
      if (!user || Number(user.is_ai_bot || 0) !== 0) return '';
      const key = normalizeKey(user.profile_status_key);
      if (key === 'custom') return normalizeText(user.profile_status_text);
      const option = PROFILE_STATUS_OPTIONS.find((item) => item.key === key);
      return option?.key ? t(option.label) : '';
    }
    function previewLine(user) {
      const handle = user?.username ? `@${user.username}` : '';
      return [handle, label(user)].filter(Boolean).join(' \u2022 ');
    }
    function getSelection() {
      const currentUser = getCurrentUser();
      const selectEl = $('#profileUserStatusSelect');
      const inputEl = $('#profileCustomStatus');
      const key = normalizeKey(selectEl ? selectEl.value : (currentUser?.profile_status_key || ''));
      const text = normalizeText(inputEl ? inputEl.value : (currentUser?.profile_status_text || ''));
      return { key, text: key === 'custom' ? text : '' };
    }
    function renderOptions() {
      const selectEl = $('#profileUserStatusSelect');
      if (!selectEl) return;
      const selectedKey = normalizeKey(getCurrentUser()?.profile_status_key || '');
      selectEl.innerHTML = PROFILE_STATUS_OPTIONS.map((option) => `<option value="${esc(option.key)}">${esc(t(option.label))}</option>`).join('');
      selectEl.value = selectedKey;
    }
    function syncSelection() {
      const { key, text } = getSelection();
      const selectEl = $('#profileUserStatusSelect');
      if (selectEl) selectEl.value = key;
      $('#profileCustomStatusWrap')?.classList.toggle('hidden', key !== 'custom');
      const preview = $('#profileUserStatusPreview');
      if (preview) preview.textContent = previewLine({ ...getCurrentUser(), profile_status_key: key, profile_status_text: text }) || t('No status');
    }
    function hydrate() {
      const currentUser = getCurrentUser();
      const customInput = $('#profileCustomStatus');
      if (customInput) customInput.value = normalizeKey(currentUser?.profile_status_key) === 'custom' ? normalizeText(currentUser?.profile_status_text) : '';
      renderOptions();
      syncSelection();
    }
    function bindEvents() {
      if (bound) return;
      bound = true;
      $('#profileUserStatusSelect')?.addEventListener('change', (event) => {
        syncSelection();
        if (event.target.value === 'custom') $('#profileCustomStatus')?.focus();
        setProfileStatus('');
      });
      $('#profileCustomStatus')?.addEventListener('input', () => {
        syncSelection();
        setProfileStatus('');
      });
    }

    return { bindEvents, getSelection, hydrate, label, normalizeKey, normalizeText, syncSelection };
  }

  function createInviteRuntimeAdapter(scope = {}) {
    with (scope) {
      const chatInviteTokenPattern = /^[A-Za-z0-9_-]{32,128}$/;
      let chatInviteLinkLoadSeq = 0;

      function normalizeChatInviteToken(value) {
        const tokenValue = String(value || '').trim();
        return chatInviteTokenPattern.test(tokenValue) ? tokenValue : '';
      }

      function chatInviteTokenFromPath(pathname = '') {
        const match = String(pathname || '').match(/^\/join\/([A-Za-z0-9_-]{32,128})\/?$/);
        return normalizeChatInviteToken(match?.[1]);
      }

      function chatInviteTokenFromUrl(value = '') {
        const raw = String(value || '').trim();
        if (!raw) return '';
        try {
          const parsed = new URL(raw, location.origin);
          if (parsed.origin !== location.origin) return '';
          return chatInviteTokenFromPath(parsed.pathname);
        } catch (e) {
          return '';
        }
      }

      function renderLinkAnchor(url, label = url, { labelIsHtml = false } = {}) {
        const href = esc(url);
        const safeLabel = labelIsHtml ? String(label || '') : esc(label);
        const inviteToken = chatInviteTokenFromUrl(url);
        if (inviteToken) {
          return `<a href="${href}" rel="noopener noreferrer" data-chat-invite-token="${esc(inviteToken)}">${safeLabel}</a>`;
        }
        return `<a href="${href}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`;
      }

      function isInviteCapableGroupChat(chat) {
        return Boolean(chat && chat.type === 'group' && !isNotesChat(chat) && Number(chat.is_document || 0) !== 1 && !isGeneralChat(chat));
      }

      function canManageInviteLink(chat = getChatById(currentChatId)) {
        return Boolean(
          currentUser
          && isInviteCapableGroupChat(chat)
          && (chat.capabilities && typeof chat.capabilities === 'object' && 'manage_invite' in chat.capabilities
            ? chat.capabilities.manage_invite === true
            : (currentUser.is_admin || Number(chat.created_by || 0) === Number(currentUser.id)))
        );
      }

      function setChatInviteLinkStatus(message, type = '') {
        const el = $('#chatInviteLinkStatus');
        if (!el) return;
        el.textContent = message ? tx(message) : '';
        el.classList.toggle('is-error', type === 'error');
        el.classList.toggle('is-success', type === 'success');
        el.classList.toggle('is-pending', type === 'pending');
      }

      function setChatInviteLinkInputValue(value = '', chatId = currentChatId) {
        const input = $('#chatInviteLinkInput');
        if (!input) return;
        const url = String(value || '');
        input.value = url;
        input.title = url;
        input.dataset.chatId = chatId ? String(chatId) : '';
      }

      function renderChatInviteLinkForm(chat = getChatById(currentChatId)) {
        const section = $('#chatInviteLinkSection');
        if (!section) return;
        const visible = canManageInviteLink(chat);
        section.classList.toggle('hidden', !visible);
        setChatInviteLinkStatus('');
        if (!visible) {
          setChatInviteLinkInputValue('');
          return;
        }
        const input = $('#chatInviteLinkInput');
        if (input && (input.dataset.chatId !== String(chat?.id || '') || !input.value)) {
          setChatInviteLinkInputValue('', chat?.id || currentChatId);
          loadCurrentChatInviteLink();
        }
      }

      function inviteLinkUrlFromPayload(payload = {}) {
        payload = payload || {};
        if (payload.url) return String(payload.url);
        if (payload.path) return new URL(String(payload.path), location.origin).href;
        if (payload.token) return new URL(`/join/${encodeURIComponent(String(payload.token))}`, location.origin).href;
        return '';
      }

      async function loadCurrentChatInviteLink(options = {}) {
        const chat = getChatById(currentChatId);
        if (!canManageInviteLink(chat)) return null;
        const seq = ++chatInviteLinkLoadSeq;
        if (!options.silent) setChatInviteLinkStatus('Loading...', 'pending');
        try {
          const payload = await api(`/api/chats/${currentChatId}/invite-link`);
          if (seq !== chatInviteLinkLoadSeq) return payload;
          const url = inviteLinkUrlFromPayload(payload);
          setChatInviteLinkInputValue(url, currentChatId);
          if (!options.silent) setChatInviteLinkStatus('');
          return payload;
        } catch (error) {
          if (seq !== chatInviteLinkLoadSeq) return null;
          if (!options.silent) {
            const message = error.message || 'Could not copy invite link';
            setChatInviteLinkStatus(message, 'error');
            showCenterToast(message);
          }
          return null;
        }
      }

      async function copyCurrentChatInviteLink() {
        const chat = getChatById(currentChatId);
        if (!canManageInviteLink(chat)) return null;
        setChatInviteLinkStatus('Loading...', 'pending');
        try {
          const input = $('#chatInviteLinkInput');
          let payload = null;
          let url = input && input.dataset.chatId === String(currentChatId) ? input.value : '';
          if (!url) {
            payload = await loadCurrentChatInviteLink({ silent: true });
            url = inviteLinkUrlFromPayload(payload);
          }
          if (!url) throw new Error('Could not copy invite link');
          const copied = await copyTextToClipboard(url);
          if (!copied) throw new Error('Could not copy invite link');
          setChatInviteLinkStatus('Invite link copied', 'success');
          showCenterToast('Invite link copied');
          return payload || { url };
        } catch (error) {
          const message = error.message || 'Could not copy invite link';
          setChatInviteLinkStatus(message, 'error');
          showCenterToast(message);
          return null;
        }
      }

      async function refreshCurrentChatInviteLink() {
        const chat = getChatById(currentChatId);
        if (!canManageInviteLink(chat)) return null;
        if (!(await window.BananzaDialogs.confirm('Refresh invite link? Old link will stop working.'))) return null;
        setChatInviteLinkStatus('Refreshing...', 'pending');
        try {
          const payload = await api(`/api/chats/${currentChatId}/invite-link/rotate`, { method: 'POST' });
          const url = inviteLinkUrlFromPayload(payload);
          setChatInviteLinkInputValue(url, currentChatId);
          const copied = await copyTextToClipboard(url);
          if (!copied) throw new Error('Could not copy invite link');
          setChatInviteLinkStatus('New invite link copied', 'success');
          showCenterToast('New invite link copied');
          return payload;
        } catch (error) {
          const message = error.message || 'Could not refresh invite link';
          setChatInviteLinkStatus(message, 'error');
          showCenterToast(message);
          return null;
        }
      }

      async function joinChatInviteToken(tokenValue, options = {}) {
        const inviteToken = normalizeChatInviteToken(tokenValue);
        if (!inviteToken) {
          showCenterToast('Invite link is invalid');
          return null;
        }
        showCenterToast('Joining chat...');
        try {
          const result = await api(`/api/chat-invites/${encodeURIComponent(inviteToken)}/join`, { method: 'POST' });
          const targetChatId = Number(result?.chatId || result?.chat?.id || 0);
          if (result?.chat && !getChatById(targetChatId)) applyChatUpdate(result.chat);
          await loadChats({ silent: true });
          if (targetChatId) await openChat(targetChatId);
          closeChatHeaderActions?.();
          if (options.replaceHistory && history?.replaceState) history.replaceState(history.state || {}, '', '/');
          showCenterToast(result?.joined === false ? 'Chat opened' : 'Joined chat');
          return result || null;
        } catch (error) {
          if (options.replaceHistory && history?.replaceState) history.replaceState(history.state || {}, '', '/');
          const message = error.message || 'Could not join chat by link';
          showCenterToast(message);
          return null;
        }
      }

      return {
        normalizeChatInviteToken, chatInviteTokenFromPath, chatInviteTokenFromUrl, renderLinkAnchor,
        isInviteCapableGroupChat, canManageInviteLink, setChatInviteLinkStatus, renderChatInviteLinkForm,
        copyCurrentChatInviteLink, refreshCurrentChatInviteLink, joinChatInviteToken,
      };
    }
  }

  shellRoot.inviteRuntimeAdapter = { createInviteRuntimeAdapter };

  function createEventController(options = {}) {
    const scope = options.scope || {};
    let bound = false;

    function bindAll() {
      if (bound) return false;
      bound = true;
      scope.__bananzaShellEventScope = scope;
      with (scope) {
        window.BananzaApp.shell.bindActionHints();
        const syncComposerHistoryNavigationEffects = () => {
          saveComposerDraft(currentChatId);
          autoResize();
          syncMentionOpenButton();
          window.BananzaVoiceHooks?.refreshComposerState?.();
          updateComposerAiOverrideState().catch(() => {});
          updateMentionPicker();
        };
        const handleComposerHistorySwipe = (direction) => {
          if (!composerTextController?.navigateComposerHistory?.(currentChatId, direction)) return false;
          syncComposerHistoryNavigationEffects();
          return true;
        };
        mobileComposerGuard?.setComposerHistorySwipeHandler?.(handleComposerHistorySwipe);
        setupPasswordPreviewToggles();
        setupMessageSwipeGestures();
        setupMobileComposerGestureGuard();
        setupMobileMessageInteractionGuard();
        wireAiBotToggleLabels();
        ensureSearchPanelReady();
        document.addEventListener('click', (e) => {
          if (isFollowupClickSuppressPassThroughTarget(e.target)) return;
          if (
            Date.now() >= composerStateController.mentionPickerClickSuppressUntil
            && Date.now() >= contextConvertPickerClickSuppressUntil
            && !mobileComposerGuard?.isAvatarUserMenuClickSuppressed?.()
            && !searchController?.isFollowupClickSuppressed?.()
            && !mobileComposerGuard?.isMobileComposerDismissClickSuppressed?.()
            && !mediaViewerController?.isFollowupClickSuppressed?.()
          ) return;
          e.preventDefault();
          e.stopImmediatePropagation();
        }, true);
        document.addEventListener('click', (e) => {
          const link = e.target?.closest?.('a[data-chat-invite-token]');
          if (!link) return;
          const inviteToken = chatInviteTokenFromUrl(link.getAttribute('href') || '') || normalizeChatInviteToken(link.dataset.chatInviteToken);
          if (!inviteToken) return;
          e.preventDefault();
          e.stopPropagation();
          joinChatInviteToken(inviteToken).catch((error) => {
            console.warn('[chat-invite] join failed:', error.message);
          });
        });
        const dismissMentionPickerOutsideGesture = (e) => composerMentionsController?.dismissMentionPickerOutsideGesture?.(e);
        const dismissContextConvertPickerOutsideGesture = (e) => {
          const picker = $('#contextConvertPicker');
          if (!picker || picker.classList.contains('hidden')) return;
          const target = e.target;
          if (picker.contains(target) || target?.closest?.('#composerContextConvertBtn')) return;
          hideContextConvertPicker({ immediate: true });
          if (isPickerDismissPassThroughTarget(target)) return;
          consumeOutsidePickerDismissGesture(e, suppressContextConvertPickerFollowupClick);
        };
        document.addEventListener('pointerdown', dismissMentionPickerOutsideGesture, { passive: false, capture: true });
        document.addEventListener('touchstart', dismissMentionPickerOutsideGesture, { passive: false, capture: true });
        document.addEventListener('pointerdown', dismissContextConvertPickerOutsideGesture, { passive: false, capture: true });
        document.addEventListener('touchstart', dismissContextConvertPickerOutsideGesture, { passive: false, capture: true });
    
        // Send message
        sendBtn.addEventListener('click', (e) => {
          e.preventDefault();
          sendBtn.blur();
          sendMessage();
          // Keep keyboard open on mobile
          if (isMobileLayoutViewport()) msgInput.focus();
        });
        bindTouchSafeButtonActivation(mentionOpenBtn, ({ startKeyboardOpen }) => {
          openMentionPickerFromButton({ keyboardAttached: startKeyboardOpen }).catch((error) => {
            console.warn('[mentions] composer picker open failed:', error.message);
          });
        });
        bindTouchSafeButtonActivation(composerContextConvertBtn, ({ startKeyboardOpen }) => {
          openComposerContextConvertPicker({ keyboardAttached: startKeyboardOpen }).catch((error) => {
            console.warn('[context-convert] composer picker open failed:', error.message);
          });
        });
        msgInput.addEventListener('beforeinput', (e) => {
          handleComposerCustomEmojiBeforeInput(e);
        });
        msgInput.addEventListener('paste', (e) => {
          composerFilesController?.handlePaste(e).catch((error) => {
            console.warn('[composer] clipboard attachment failed:', error.message);
          });
        });
        msgInput.addEventListener('keydown', (e) => {
          if (handleMentionPickerKeydown(e)) return;
          if (handleComposerCustomEmojiKeydown(e)) return;
          if (handleComposerHistoryKeydown(e, currentChatId)) {
            syncComposerHistoryNavigationEffects();
            return;
          }
          if (e.key === 'Enter') {
            if (sendByEnter && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); sendMessage(); }
            else if (!sendByEnter && e.ctrlKey) { e.preventDefault(); sendMessage(); }
          }
        });
        msgInput.addEventListener('input', () => {
          composerStateController.resetComposerHistoryNavigation?.();
          normalizeComposerInputValue();
          saveComposerDraft(currentChatId);
          autoResize();
          syncMentionOpenButton();
          window.BananzaVoiceHooks?.refreshComposerState?.();
          updateComposerAiOverrideState().catch(() => {});
          updateMentionPicker();
          // Typing indicator
          if (!composerStateController.typingSendTimeout) {
            sendTyping();
            composerStateController.typingSendTimeout = setTimeout(() => { composerStateController.typingSendTimeout = null; }, 2000);
          }
        });
        msgInput.addEventListener('focus', () => {
          mobileComposerGuard?.clearIosComposerBlurTimer?.();
          mobileComposerGuard?.setIosComposerFocused?.(true);
          getIosViewportBaselineHeight();
          queueIosViewportLayoutSync();
        });
        msgInput.addEventListener('blur', () => {
          mobileComposerGuard?.scheduleIosComposerBlur?.();
        });
        composerAiOverrideModeEl?.addEventListener('change', () => {
          composerAiOverrideState.mode = composerAiOverrideModeEl.value || 'auto';
          renderComposerAiOverride();
        });
        composerAiOverrideDocumentFormatEl?.addEventListener('change', () => {
          composerAiOverrideState.documentFormat = composerAiOverrideDocumentFormatEl.value || 'md';
          renderComposerAiOverride();
        });
        msgInput.addEventListener('click', () => {
          snapComposerSelectionToCustomEmojiBoundary();
          updateMentionPicker();
        });
        msgInput.addEventListener('keyup', (e) => {
          snapComposerSelectionToCustomEmojiBoundary();
          if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) updateMentionPicker();
        });
        window.visualViewport?.addEventListener('resize', () => {
          const mentionPickerDismissed = dismissMentionPickerAfterKeyboardClose();
          if (mentionPickerDismissed) forceMobileViewportLayoutSync();
          positionEmojiPicker();
          positionMentionPicker();
          positionContextConvertPicker();
          positionAvatarUserMenu(avatarUserMenuState?.anchor);
          positionMessageActionSurfaces();
          scheduleRetryLayout();
          queueIosViewportLayoutSync();
        });
        window.visualViewport?.addEventListener('scroll', () => {
          const mentionPickerDismissed = dismissMentionPickerAfterKeyboardClose();
          if (mentionPickerDismissed) forceMobileViewportLayoutSync();
          positionEmojiPicker();
          positionMentionPicker();
          positionContextConvertPicker();
          positionAvatarUserMenu(avatarUserMenuState?.anchor);
          positionMessageActionSurfaces();
          queueIosViewportLayoutSync();
        });
        window.addEventListener('resize', () => {
          positionEmojiPicker();
          positionContextConvertPicker();
          positionMessageActionSurfaces();
          scheduleRetryLayout();
          queueIosViewportLayoutSync();
        });
        document.addEventListener('pointerdown', (e) => {
          const menu = $('#avatarUserMenu');
          if (!menu || menu.classList.contains('hidden')) return;
          if (menu.contains(e.target) || e.target.closest('.msg-group-avatar')) return;
          hideAvatarUserMenu();
        });
        document.addEventListener('pointerdown', (e) => {
          if (!messagePollRenderer?.getState?.().activePulseVoterPopover) return;
          if (e.target.closest('[data-poll-voter-avatar], [data-poll-voter-more], [data-poll-voter-popover]')) return;
          clearActivePulseVoterPopover();
        });
    
        // File attach and poll composer
        syncMentionOpenButton();
        renderComposerAiOverride();
        composerFilesController?.bindAttachMenuEvents?.({
          openPollComposer: () => openPollComposer(),
          openLocationPicker: () => composerLocationController?.openLocationPicker?.(),
        });
        composerLocationController?.bindEvents?.({ bindAsyncActionButtons, withActionButtons });
        pollComposerController?.bindPollComposerEvents?.();
    
        // Emoji
        bindTouchSafeButtonActivation(emojiBtn, ({ keepKeyboardOpen }) => {
          toggleEmojiPicker(emojiBtn, { keepKeyboardOpen });
        });
    
        mediaViewerController?.bindEvents?.();
    
        reactionController?.bindEvents?.();
    
        contextMenusController?.bindEvents?.();
    
        folderUiController.bindEvents({ bindTouchSafeButtonActivation });

        window.BananzaApp?.folders?.createMobileGesturesController?.({
          window,
          dom: {
            chatFolderListSurface,
            chatList,
            sidebar,
            chatSearch,
            chatListPullIndicator,
            chatListPullLabel,
          },
          constants: {
            CHAT_FOLDER_SWIPE_START_PX,
            CHAT_FOLDER_SWIPE_EDGE_DAMPING,
            CHAT_FOLDER_SWIPE_EDGE_MAX_PX,
            CHAT_LIST_PULL_TRIGGER_PX,
            CHAT_LIST_PULL_THRESHOLD,
            CHAT_LIST_PULL_MAX_OFFSET,
            CHAT_LIST_PULL_REFRESH_OFFSET,
          },
          actions: {
            isMobileLayoutViewport,
            isMobileViewportLayoutLocked,
            getFolders: () => chatFolderStore.getFolders(),
            getChatFolderPageRows,
            clamp,
            clearChatContextLongPress,
            resetChatFolderSwipeSurface,
            getAdjacentChatFolderPage,
            canAnimateChatFolderSwipe,
            prepareChatFolderSwipePager,
            setChatFolderSwipeOffset,
            destroyChatFolderSwipePager,
            suppressNextChatItemTap,
            getChatFolderSwipeCommitDistance,
            transitionToChatFolder,
            snapChatFolderSwipeBack,
            showCenterToast,
            tx,
            hasActiveChatListRequest: () => chatListService.hasActiveChatListRequest(),
          },
        })?.bindEvents?.();

        const preloadFeaturePack = (featureNames) => {
          const loader = window.BananzaApp?.featureLoader;
          if (!loader?.preloadFeature) return;
          const names = Array.isArray(featureNames) ? featureNames : [featureNames];
          names.filter(Boolean).forEach((featureName) => {
            loader.preloadFeature(featureName).catch((error) => {
              console.warn(`[feature-loader] ${featureName} preload failed:`, error?.message || error);
            });
          });
        };

        const bindFeaturePreload = (target, featureNames) => {
          if (!target) return;
          const names = (Array.isArray(featureNames) ? featureNames : [featureNames]).filter(Boolean);
          if (!names.length) return;
          target.__bananzaFeaturePreloadBound = target.__bananzaFeaturePreloadBound || new Set();
          const pendingNames = names.filter((name) => !target.__bananzaFeaturePreloadBound.has(name));
          if (!pendingNames.length) return;
          pendingNames.forEach((name) => target.__bananzaFeaturePreloadBound.add(name));
          let started = false;
          const start = () => {
            if (started) return;
            started = true;
            preloadFeaturePack(pendingNames);
          };
          target.addEventListener('pointerenter', start, { passive: true });
          target.addEventListener('pointerdown', start, { passive: true });
          target.addEventListener('touchstart', start, { passive: true });
          target.addEventListener('focus', start);
        };

        bindFeaturePreload($('#settingsBtn'), 'settings');
        bindFeaturePreload(searchBtn, 'search');
        bindFeaturePreload(chatSearchToggle, 'search');
        bindFeaturePreload(chatShotBtn, 'context-chatshot-runtime');
        bindFeaturePreload(composerContextConvertBtn, 'context-chatshot-runtime');

        // Sidebar search
        window.BananzaApp.shell.bindSidebarActions();
        setChatSearchOpen(false, { clear: true, focus: false, render: false });
        chatSearchToggle?.addEventListener('click', () => {
          if (isChatSearchOpen()) {
            setChatSearchOpen(false, { clear: true, focus: true });
            return;
          }
          setChatSearchOpen(true, { focus: true });
        });
        chatSearch.addEventListener('input', () => {
          if (!isChatSearchOpen()) setChatSearchOpen(true);
          renderChatList(chatSearch.value);
        });
        chatSearchClear?.addEventListener('click', () => {
          setChatSearchOpen(false, { clear: true, focus: true });
        });
    
        // Back button (mobile)
        bindTouchSafeButtonActivation(backBtn, () => {
          if (hasOpenModal()) {
            closeTopModal();
            return;
          }
          if (isSearchPanelOpen()) {
            closeSearchPanel();
            return;
          }
          if (searchController?.hasPopStateSkipPending?.()) {
            queueSearchPanelPendingAction(() => {
              navigateBackToChatList({ fromInAppButton: true });
            });
            return;
          }
          if (backBtn.__isNavigating) return;
          const expectsHistoryPopstate = Boolean(history.state && history.state.chat);
          const finishBackNavigation = () => {
            navigateBackToChatList({ fromInAppButton: true });
            clearTimeout(backBtn.__spinTimer);
            backBtn.classList.remove('is-spinning');
            if (expectsHistoryPopstate) {
              deferBackButtonNavigationRelease();
              return;
            }
            backBtn.__isNavigating = false;
          };
          backBtn.__isNavigating = true;
          clearTimeout(backBtn.__navTimer);
          if (prefersReducedMotion()) {
            finishBackNavigation();
            return;
          }
          animateBackButton();
          backBtn.__navTimer = setTimeout(finishBackNavigation, 120);
        });
    
        // Android back gesture / button
        window.addEventListener('popstate', () => {
          if (inAppChatBackSkipNextPopstate) {
            inAppChatBackSkipNextPopstate = false;
            searchController?.resetPopStateSkip?.();
            mediaViewerController?.resetPopStateSkip?.();
            iosBackNavigationToken = 0;
            if (pendingMobileChatListHistoryNormalization) {
              normalizeMobileChatListHistoryState();
            }
            resetBackButtonNavigationState();
            return;
          }
          if (modalManager.handlePopState(null, { skipOnly: true })) return;
          if (searchController?.handlePopStateSkip?.()) return;
          if (mediaViewerController?.handlePopStateSkip?.()) return;
          if (iosBackNavigationToken > 0) {
            iosBackNavigationToken -= 1;
            resetBackButtonNavigationState();
            return;
          }
          resetBackButtonNavigationState();
          if (isFloatingSurfaceVisible(chatFolderContextMenu)) {
            hideChatFolderContextMenu({ immediate: true });
            // The picker owns the history entry; its context menu has none.
            if (getTopModal()?.id !== 'chatFolderPicker') return;
          }
          if (isFloatingSurfaceVisible(chatContextMenu)) {
            hideChatContextMenu();
            return;
          }
          if (isFloatingSurfaceVisible(mediaContextMenu)) {
            hideMediaContextMenu();
            // Fullscreen media owns this history entry; its menu has none.
            if (!imageViewer.classList.contains('hidden')) mediaViewerController?.closeMediaViewerFromHistory?.();
            return;
          }
          if (!imageViewer.classList.contains('hidden')) {
            mediaViewerController?.closeMediaViewerFromHistory?.();
            return;
          }
          if (modalManager.handlePopState()) return;
          if (isSearchPanelOpen()) {
            closeSearchPanel({ fromHistory: true });
            return;
          }
          if (isMobileLayoutViewport()) {
            const resolvedScene = getResolvedMobileBaseScene();
            if (resolvedScene === 'chat') {
              revealSidebarFromChat({ forceAnimation: true });
              normalizeMobileChatListHistoryState();
              return;
            }
            if (pendingMobileChatListHistoryNormalization || isMobileChatHistoryState(history.state)) {
              normalizeMobileChatListHistoryState();
              return;
            }
            // Already on chat list \u2014 push state back to prevent exit
            history.pushState({ view: 'chatlist' }, '');
          }
        });
    
        // New chat / folders
        $('#newChatBtn').addEventListener('click', openNewChatModal);
        // Create group
        $('#createGroupBtn').addEventListener('click', async () => {
          const name = $('#groupName').value.trim();
          if (!name) { (await window.BananzaDialogs.alert('Enter group name')); return; }
          const selected = [...$$('#userListGroup .user-list-item.selected')].map(el => +el.dataset.uid);
          try {
            const chat = await api('/api/chats', { method: 'POST', body: { name, type: 'group', memberIds: selected } });
            closeAllModals();
            await loadChats();
            openChat(chat.id);
          } catch (e) { (await window.BananzaDialogs.alert(e.message)); }
        });
        $('#createDocumentBtn')?.addEventListener('click', async () => {
          const name = ($('#documentName')?.value || '').trim();
          if (!name) { (await window.BananzaDialogs.alert(t('Enter document title'))); return; }
          const selected = [...$$('#userListDocument .user-list-item.selected')].map(el => +el.dataset.uid);
          try {
            const chat = await api('/api/documents', { method: 'POST', body: { title: name, memberIds: selected } });
            closeAllModals();
            await loadChats();
            openChat(chat.id);
          } catch (e) { (await window.BananzaDialogs.alert(e.message)); }
        });
        newFolderTabController.bindEvents();
        folderManageModalController.bindEvents();
    
        // Modal tabs
        initNewChatTabSwipePager();
        newChatModal.querySelectorAll('.modal-tab').forEach(tab => {
          tab.addEventListener('click', () => {
            const nextTab = normalizeNewChatModalTab(tab.dataset.tab);
            const tabs = NEW_CHAT_MODAL_TABS;
            const currentIndex = tabs.indexOf(getNewChatModalActiveTab());
            const nextIndex = tabs.indexOf(nextTab);
            setNewChatModalTab(nextTab, {
              animate: true,
              direction: nextIndex >= currentIndex ? 1 : -1,
              source: 'tab',
            });
          });
        });
        const adminBotAuditCloseBtn = document.querySelector('#adminBotAuditModal .modal-close');
        if (adminBotAuditCloseBtn) {
          adminBotAuditCloseBtn.textContent = '\u2715';
          adminBotAuditCloseBtn.setAttribute('aria-label', 'Close');
          adminBotAuditCloseBtn.setAttribute('title', 'Close');
        }
    
        // Modal close buttons
        $$('.modal-close').forEach(btn => {
          btn.addEventListener('click', (e) => {
            const modal = e.currentTarget.closest('.modal');
            if (!modal) return;
            closeModal(modal.id);
          });
        });
        $$('.modal').forEach(modal => {
          modal.addEventListener('click', (e) => {
            const entry = modalEntryOf(modal.id);
            if (!entry?.closeOnBackdrop) return;
            if (e.target === modal && getTopModal()?.id === modal.id) closeModal(modal.id);
          });
        });
    
        forwardingController?.bindEvents?.();
    
        // Settings controllers
        settingsModalController.bindEvents({ bindTouchSafeButtonActivation, animateChatHeaderActionButton });
        weatherSettingsController.bindEvents({ bindAsyncActionButtons, withActionButtons });
        mapSettingsController?.bindEvents?.({ bindAsyncActionButtons, withActionButtons });
        notificationSettingsController.bindEvents({ bindAsyncActionButtons });
        soundSettingsController.bindEvents();
    
        // Settings feature/admin buttons
        const bindLazyAiAdminPanel = (id, handler, runtimePacks = []) => {
          const button = document.getElementById(id);
          if (!button || button.dataset.bananzaAiAdminPanelBound === '1') return;
          button.dataset.bananzaAiAdminPanelBound = '1';
          bindFeaturePreload(button, ['ai-admin-ui', 'ai-admin-events', ...runtimePacks]);
          button.addEventListener('click', () => {
            const result = handler?.();
            if (result && typeof result.catch === 'function') {
              result.catch((error) => console.error('AI admin action failed', error));
            }
          });
        };
        const bindAiAdminAvailabilityToggle = (enabledId, availabilityId) => {
          const enabledToggle = document.getElementById(enabledId);
          const availabilityToggle = document.getElementById(availabilityId);
          if (!enabledToggle || !availabilityToggle) return;
          enabledToggle.addEventListener('change', () => {
            availabilityToggle.disabled = !enabledToggle.checked;
          });
        };
        $('#settingsChangePassword').addEventListener('click', openChangePasswordModal);
        bindFeaturePreload($('#settingsAdminPanel'), 'admin');
        bindFeaturePreload($('#settingsBackupPanel'), 'admin');
        $('#settingsAdminPanel').addEventListener('click', openAdminModal);
        $('#settingsBackupPanel')?.addEventListener('click', openBackupExportModal);
        bindLazyAiAdminPanel('settingsAiBotsPanel', openAiBotSettingsModal, ['openai-runtime']);
        bindLazyAiAdminPanel('settingsYandexAiPanel', openYandexAiSettingsModal, ['local-providers-runtime']);
        bindLazyAiAdminPanel('settingsDeepSeekAiPanel', openDeepseekAiSettingsModal, ['local-providers-runtime']);
        bindLazyAiAdminPanel('settingsQwenAiPanel', openQwenAiSettingsModal, ['local-providers-runtime']);
        bindLazyAiAdminPanel('settingsGrokAiPanel', openGrokAiSettingsModal, ['grok-runtime']);
        bindAiAdminAvailabilityToggle('contextConvertBotEnabled', 'contextConvertBotAvailableAllChats');
        bindAiAdminAvailabilityToggle('chatShotBotEnabled', 'chatShotBotAvailableAllChats');
        bindAsyncActionButtons('backupExportDownloadBtn', null, 'Preparing backup...', downloadBackupExport);
        bindAsyncActionButtons('backupRestorePreviewBtn', null, 'Validating backup...', previewBackupRestore);
        bindAsyncActionButtons('backupRestoreApplyBtn', null, 'Applying restore...', applyBackupRestore);
        $('#backupRestoreFilePickBtn')?.addEventListener('click', () => $('#backupRestoreFile')?.click());
        $('#backupRestoreFile')?.addEventListener('change', () => resetBackupRestoreState({ clearFile: false }));
        syncBackupRestoreFileName();
    
        // Change password save
        $('#cpSaveBtn').addEventListener('click', async () => {
          await withActionButtons('cpSaveBtn', 'Saving...', async () => {
            const cpErr = $('#cpError');
            const cpOk = $('#cpSuccess');
            cpErr.textContent = '';
            cpOk.textContent = '';
            const oldPass = $('#cpOldPass').value;
            const newPass = $('#cpNewPass').value;
            const confirmPass = $('#cpNewPassConfirm').value;
            if (!oldPass || !newPass) { cpErr.textContent = 'Fill in all fields'; return; }
            if (newPass !== confirmPass) { cpErr.textContent = 'New passwords do not match'; return; }
            if (newPass.length < 6) { cpErr.textContent = 'Password must be at least 6 characters'; return; }
            try {
              const result = await api('/api/profile/change-password', { method: 'POST', body: { oldPassword: oldPass, newPassword: newPass } });
              if (result?.current_revoked) {
                logout({ notifyServer: false });
                return;
              }
              cpOk.textContent = Number(result?.revoked_sessions || 0) > 0
                ? t('Password changed. Other devices were signed out.')
                : 'Password changed successfully!';
              resetChangePasswordFields();
            } catch (e) { cpErr.textContent = e.message; }
          });
        });
    
        // Profile button
        bindTouchSafeButtonActivation(currentUserInfo, () => openMenuDrawer(currentUserInfo));
    
        // Chat header actions
        bindTouchSafeButtonActivation(chatInfoBtn, () => {
          toggleChatHeaderActions();
        });
        bindTouchSafeButtonActivation(chatSettingsActionBtn, () => {
          closeChatHeaderActions();
          animateChatHeaderActionButton(chatSettingsActionBtn);
          openChatInfoModal(chatSettingsActionBtn);
        });
        bindTouchSafeButtonActivation(chatShotBtn, () => {
          closeChatHeaderActions();
          animateChatHeaderActionButton(chatShotBtn);
          runChatShotGeneration();
        });
    
        // Compact view toggle (per-chat)
        $('#compactViewToggle').addEventListener('change', (e) => {
          compactView = e.target.checked;
          if (currentChatId) {
            if (compactView) compactViewMap[currentChatId] = true;
            else delete compactViewMap[currentChatId];
            localStorage.setItem('compactViewMap', JSON.stringify(compactViewMap));
          }
          messagesEl.classList.toggle('compact-view', compactView);
          // Re-render
          if (currentChatId) openChat(currentChatId);
        });
        $('#chatNotifyToggle')?.addEventListener('change', () => saveChatPreferences());
        $('#chatSoundToggle')?.addEventListener('change', () => saveChatPreferences());
        $('#chatAllowUnpinAnyPinToggle')?.addEventListener('change', () => saveChatPinSettings());
        $('#copyChatInviteLinkBtn')?.addEventListener('click', () => copyCurrentChatInviteLink());
        $('#refreshChatInviteLinkBtn')?.addEventListener('click', () => refreshCurrentChatInviteLink());
    
        // Logout
        $('#profileLogoutBtn')?.addEventListener('click', async () => { if ((await window.BananzaDialogs.confirm('Logout?'))) logout(); });
    
        // Load more
        loadMoreBtn.addEventListener('click', loadMore);
        const keepScrollBottomButtonKeyboardState = (e) => {
          if (!shouldPreserveKeyboardForScrollBottomGesture(e)) return;
          e.preventDefault();
        };
        const activateScrollBottomFromGesture = (e) => {
          if (Date.now() < scrollBottomFollowupClickSuppressUntil) {
            e.preventDefault?.();
            return;
          }
          if (!shouldPreserveKeyboardForScrollBottomGesture(e)) return;
          suppressScrollBottomFollowupClick();
          activateScrollBottomButton();
          e.preventDefault();
          e.stopPropagation();
        };
        scrollBottomBtn?.addEventListener('pointerdown', keepScrollBottomButtonKeyboardState, { passive: false });
        scrollBottomBtn?.addEventListener('pointerup', activateScrollBottomFromGesture, { passive: false });
        scrollBottomBtn?.addEventListener('touchstart', keepScrollBottomButtonKeyboardState, { passive: false });
        scrollBottomBtn?.addEventListener('touchend', activateScrollBottomFromGesture, { passive: false });
        scrollBottomBtn?.addEventListener('click', (e) => {
          if (Date.now() < scrollBottomFollowupClickSuppressUntil) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          activateScrollBottomButton();
        });
        messagesEl.addEventListener('wheel', noteMessageScrollUserIntent, { passive: true });
        messagesEl.addEventListener('touchmove', noteMessageScrollUserIntent, { passive: true });
    
        // Scroll to load more
        messagesEl.addEventListener('scroll', () => {
          hideAvatarUserMenu();
          hideFloatingMessageActions({ immediate: true });
          if (contextConvertPickerState.active && contextConvertPickerState.mode === 'message') hideContextConvertPicker();
          else positionContextConvertPicker();
          cancelPendingMediaBottomScrollIfNeeded();
          if (!scrollController.isScrollAnchorSaveSuppressed() && !openChatController.isLoadingMore() && !openChatController.isLoadingMoreAfter()) scheduleScrollAnchorSave();
          scheduleScrollDateIndicatorUpdate({ show: true });
          maybeLoadMoreAtTop();
          maybeLoadMoreAtBottom();
          if (!scrollController.isScrollAnchorSaveSuppressed() && isNearBottom(8)) markCurrentChatReadIfAtBottom();
          updateScrollBottomButton();
        });
    
        document.addEventListener('pointerdown', dismissEmojiPickerOutsideGesture, { passive: true, capture: true });
    
        // Reply bar close
        bindTouchSafeButtonActivation($('#replyBarClose'), ({ event, startKeyboardOpen }) => {
          event?.stopPropagation?.();
          const keepComposerFocus = Boolean(startKeyboardOpen || isMobileComposerKeyboardOpen());
          if (composerStateController.editTo) clearEdit({ clearInput: true });
          else clearReply();
          if (keepComposerFocus) focusComposerKeepKeyboard(true);
        });
    
        searchController?.bindEvents?.({ bindTouchSafeButtonActivation, closeChatHeaderActions, animateChatHeaderActionButton });
    
        // Drag & drop
        composerTypingDragDropController?.bindDragDropEvents?.(chatView);
    
        // Escape key
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            if (contextConvertPickerState.active) {
              e.preventDefault();
              hideContextConvertPicker();
              return;
            }
            if (isFloatingSurfaceVisible(chatFolderContextMenu)) {
              e.preventDefault();
              hideChatFolderContextMenu();
              return;
            }
            if (isFloatingSurfaceVisible(chatContextMenu)) {
              e.preventDefault();
              hideChatContextMenu();
              return;
            }
            if (isFloatingSurfaceVisible(mediaContextMenu)) {
              e.preventDefault();
              hideMediaContextMenu();
              return;
            }
            if (hasOpenModal()) {
              e.preventDefault();
              closeTopModal();
              return;
            }
            if (isSearchPanelOpen()) {
              e.preventDefault();
              closeSearchPanel();
              return;
            }
            if (chatHeaderActionsOpen) {
              e.preventDefault();
              closeChatHeaderActions();
              focusElementIfPossible(chatInfoBtn);
              return;
            }
            if (isChatSearchOpen()) {
              e.preventDefault();
              setChatSearchOpen(false, { clear: true, focus: true });
              return;
            }
            hideAvatarUserMenu();
            clearReply();
          }
        });
      }
      return true;
    }

    return { bindAll };
  }

  shellRoot.profileStatusEditor = { createProfileStatusEditor, PROFILE_STATUS_OPTIONS };
  shellRoot.createEventController = createEventController;
  shellRoot.bindSidebarActions = bindSidebarActions;
  shellRoot.bindActionHints = bindActionHints;
})();

// New chat modal: user search filtering and smart ordering.
(function () {
  'use strict';

  const root = window.BananzaApp = window.BananzaApp || {};
  const shellRoot = root.shell = root.shell || {};

  function isBot(user) {
    return Number(user && user.is_ai_bot || 0) === 1;
  }

  function buildLastTimeByUserId(chats) {
    const map = new Map();
    (Array.isArray(chats) ? chats : []).forEach((chat) => {
      const userId = Number(chat && chat.type === 'private' && chat.private_user && chat.private_user.id || 0);
      if (!userId || !chat.last_time) return;
      const prev = map.get(userId);
      if (!prev || String(chat.last_time) > String(prev)) map.set(userId, String(chat.last_time));
    });
    return map;
  }

  // Humans before bots, online first, then recent private conversations, then alphabetical.
  function sortUsers(users, { chats = [], onlineUsers = null } = {}) {
    const lastTimeByUserId = buildLastTimeByUserId(chats);
    const isOnline = (user) => !isBot(user) && (
      Boolean(user && user.online) || Boolean(onlineUsers && onlineUsers.has && onlineUsers.has(Number(user && user.id)))
    );
    return [...(Array.isArray(users) ? users : [])].sort((a, b) => {
      if (isBot(a) !== isBot(b)) return isBot(a) ? 1 : -1;
      if (isOnline(a) !== isOnline(b)) return isOnline(a) ? -1 : 1;
      const aTime = lastTimeByUserId.get(Number(a && a.id)) || '';
      const bTime = lastTimeByUserId.get(Number(b && b.id)) || '';
      if (aTime !== bTime) {
        if (!aTime) return 1;
        if (!bTime) return -1;
        return bTime.localeCompare(aTime);
      }
      return String(a && a.display_name || '').localeCompare(String(b && b.display_name || ''), undefined, { sensitivity: 'base' });
    });
  }

  function normalizeQuery(query) {
    return String(query || '').trim().toLowerCase().replace(/^@+/, '');
  }

  // Hides non-matching rows without re-rendering, so `.selected` state survives filtering.
  function filterList(listEl, query, { emptyText = 'No users found' } = {}) {
    if (!listEl || !listEl.querySelectorAll) return 0;
    const normalized = normalizeQuery(query);
    let visible = 0;
    listEl.querySelectorAll('.user-list-item').forEach((item) => {
      const matches = !normalized || String(item.dataset.search || '').includes(normalized);
      item.classList.toggle('hidden', !matches);
      if (matches) visible += 1;
    });
    const hasItems = Boolean(listEl.querySelector('.user-list-item'));
    let empty = listEl.querySelector('.new-chat-user-empty');
    if (hasItems && !visible) {
      if (!empty) {
        empty = listEl.ownerDocument.createElement('div');
        empty.className = 'chat-folder-picker-empty new-chat-user-empty';
        listEl.appendChild(empty);
      }
      empty.textContent = emptyText;
      empty.classList.remove('hidden');
    } else if (empty) {
      empty.classList.add('hidden');
    }
    return visible;
  }

  function bind(modal, { getEmptyText } = {}) {
    if (!modal || modal.dataset.userSearchBound === '1') return;
    modal.dataset.userSearchBound = '1';
    modal.__newChatUserSearchEmptyText = getEmptyText;
    const isSearchInput = (el) => el && el.classList && el.classList.contains('new-chat-user-search');
    modal.addEventListener('input', (event) => {
      const input = event.target;
      if (!isSearchInput(input)) return;
      const listEl = modal.ownerDocument.getElementById(input.dataset.target || '');
      filterList(listEl, input.value, { emptyText: getEmptyText ? getEmptyText() : undefined });
    });
    modal.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && isSearchInput(event.target)) event.preventDefault();
    });
  }

  function getInputs(modal) {
    return [...(modal && modal.querySelectorAll ? modal.querySelectorAll('.new-chat-user-search') : [])];
  }

  function reset(modal) {
    getInputs(modal).forEach((input) => { input.value = ''; });
  }

  function reapply(modal) {
    getInputs(modal).forEach((input) => {
      if (!input.value) return;
      const getEmptyText = modal.__newChatUserSearchEmptyText;
      filterList(modal.ownerDocument.getElementById(input.dataset.target || ''), input.value, {
        emptyText: getEmptyText ? getEmptyText() : undefined,
      });
    });
  }

  // Binds listeners once, clears the search fields and returns this API.
  function prepare(modal, options = {}) {
    bind(modal, options);
    reset(modal);
    return shellRoot.newChatUserSearch;
  }

  shellRoot.newChatUserSearch = {
    sortUsers,
    normalizeQuery,
    filterList,
    bind,
    reset,
    reapply,
    prepare,
  };
})();

(function () {
  'use strict';

  // Group roles UI for the chat info modal: member list context (who may remove,
  // promote or transfer), owner/admin actions, member permission toggles, and the
  // realtime events that change roles. Rendering of member rows stays in ui-runtime.
  const root = window.BananzaApp = window.BananzaApp || {};
  const shellRoot = root.shell = root.shell || {};

  const PERMISSION_TOGGLES = [
    ['chatMemberPermEditInfoToggle', 'edit_info'],
    ['chatMemberPermAddMembersToggle', 'add_members'],
    ['chatMemberPermPinToggle', 'pin'],
  ];
  const ROLE_EVENTS = new Set(['chat_access_updated', 'chat_member_role_updated', 'chat_owner_changed', 'chat_permissions_updated']);

  function roleRank(role) {
    if (role === 'owner') return 2;
    if (role === 'admin') return 1;
    return 0;
  }

  function capabilitiesOf(chat) {
    return chat && chat.capabilities && typeof chat.capabilities === 'object' ? chat.capabilities : null;
  }

  // Missing capabilities (old cached chats) fall back to the given default.
  function capability(chat, action, fallback) {
    const caps = capabilitiesOf(chat);
    if (caps && Object.prototype.hasOwnProperty.call(caps, action)) return caps[action] === true;
    return Boolean(fallback);
  }

  function isRoleChat(chat, { isDocumentChat, isNotesChat }) {
    return Boolean(chat && chat.type === 'group' && !isDocumentChat(chat) && !isNotesChat(chat));
  }

  function createChatRolesUi(deps = {}) {
    const $ = deps.$ || ((selector) => document.querySelector(selector));
    const t = deps.t || ((key) => key);
    const api = deps.api;
    const dialogs = deps.dialogs || window.BananzaDialogs;
    const getCurrentUser = deps.getCurrentUser || (() => null);
    const getChatById = deps.getChatById || (() => null);
    const applyChatUpdate = deps.applyChatUpdate || (() => null);
    const isDocumentChat = deps.isDocumentChat || (() => false);
    const isNotesChat = deps.isNotesChat || (() => false);
    const refreshChatInfo = deps.refreshChatInfo || (() => {});
    const invalidateMembers = deps.invalidateMembers || (() => {});

    function canEditChatInfo(chat) {
      return isDocumentChat(chat) || capability(chat, 'edit_info', true);
    }

    function canAddMembers(chat) {
      return capability(chat, 'add_members', true);
    }

    // Who the viewer may remove / promote / hand ownership to in this member list.
    function memberListContext(chat, members = []) {
      const user = getCurrentUser() || {};
      const userId = Number(user.id || 0);
      const roleOwner = members.find((member) => member.role === 'owner');
      const ownerId = Number(roleOwner ? roleOwner.id : (chat && chat.created_by) || 0);
      const roles = isRoleChat(chat, { isDocumentChat, isNotesChat });
      const self = members.find((member) => Number(member.id) === userId);
      const myRole = roles ? (chat.my_role || (self && self.role) || null) : null;
      const fallbackManager = ownerId === userId || Boolean(user.is_admin);
      const canManageMembers = Boolean(chat && chat.type === 'group') && capability(chat, 'manage_members', fallbackManager);
      const canManageAdmins = roles && capability(chat, 'manage_admins', myRole === 'owner');
      return {
        ownerId,
        canRemoveUser(member) {
          if (!canManageMembers || Number(member.id) === userId) return false;
          // No role data (old cached chat): keep the creator-based decision.
          if (user.is_admin || !roles || !myRole) return true;
          return roleRank(member.role) < roleRank(myRole);
        },
        roleActionsFor(member) {
          if (!canManageAdmins || Number(member.id) === userId || member.is_ai_bot || member.role === 'owner') return null;
          return { toggleAdmin: true, transfer: myRole === 'owner' || Boolean(user.is_admin) };
        },
      };
    }

    function bindMemberRoleActions(memberList, members = [], chatId) {
      if (!memberList) return;
      memberList.querySelectorAll('.member-role-action').forEach((button) => {
        button.addEventListener('click', async (event) => {
          event.stopPropagation();
          const targetId = Number(button.dataset.uid || 0);
          const target = members.find((member) => Number(member.id) === targetId);
          const name = (target && target.display_name) || '';
          const action = button.dataset.roleAction;
          try {
            if (action === 'transfer') {
              if (!(await dialogs.confirm(t('Transfer group ownership to {name}? You will become an admin.', { name })))) return;
              await api(`/api/chats/${chatId}/transfer-ownership`, { method: 'POST', body: { userId: targetId } });
            } else {
              const role = action === 'promote' ? 'admin' : 'member';
              const question = role === 'admin'
                ? t('Make {name} an admin?', { name })
                : t('Remove admin rights from {name}?', { name });
              if (!(await dialogs.confirm(question))) return;
              await api(`/api/chats/${chatId}/members/${targetId}/role`, { method: 'PUT', body: { role } });
            }
            invalidateMembers(chatId);
            refreshChatInfo();
          } catch (error) {
            await dialogs.alert(error.message);
          }
        });
      });
    }

    function setPermissionsStatus(message, type = '') {
      const el = $('#chatMemberPermissionsStatus');
      if (!el) return;
      el.textContent = message ? t(message) : '';
      el.classList.toggle('is-error', type === 'error');
      el.classList.toggle('is-success', type === 'success');
    }

    let permissionsChatId = 0;

    function renderPermissionsSection(chat) {
      const section = $('#chatMemberPermissionsSection');
      if (!section) return;
      const show = isRoleChat(chat, { isDocumentChat, isNotesChat }) && capability(chat, 'manage_permissions', false);
      section.classList.toggle('hidden', !show);
      if (!show) { permissionsChatId = 0; return; }
      const permissions = chat.member_permissions || {};
      PERMISSION_TOGGLES.forEach(([id, key]) => {
        const toggle = document.getElementById(id);
        if (!toggle) return;
        toggle.checked = permissions[key] !== false;
        toggle.onchange = () => { savePermission(chat.id, key, toggle.checked); };
      });
      // Keep "Saved"/errors when the same chat re-renders after its own realtime update.
      if (permissionsChatId !== Number(chat.id)) setPermissionsStatus('');
      permissionsChatId = Number(chat.id);
    }

    async function savePermission(chatId, key, value) {
      setPermissionsStatus('Saving...');
      try {
        const result = await api(`/api/chats/${chatId}/permissions`, { method: 'PUT', body: { [key]: value } });
        if (result && result.member_permissions) applyChatUpdate({ id: chatId, member_permissions: result.member_permissions });
        setPermissionsStatus('Saved', 'success');
      } catch (error) {
        setPermissionsStatus(error.message || 'Could not save member permissions', 'error');
        renderPermissionsSection(getChatById(chatId));
      }
    }

    return {
      bindMemberRoleActions,
      canAddMembers,
      canEditChatInfo,
      memberListContext,
      renderPermissionsSection,
    };
  }

  // Realtime role events. Returns true when the message was a role event.
  function handleRealtimeMessage(msg, deps = {}) {
    if (!msg || !ROLE_EVENTS.has(msg.type)) return false;
    const chatId = Number(msg.chatId || msg.chat_id || 0);
    if (!chatId) return true;
    const applyChatUpdate = deps.applyChatUpdate || (() => null);
    if (msg.type === 'chat_access_updated') {
      applyChatUpdate({
        id: chatId,
        my_role: msg.my_role || null,
        member_permissions: msg.member_permissions || null,
        capabilities: msg.capabilities || null,
      });
    } else if (msg.type === 'chat_permissions_updated' && msg.member_permissions) {
      applyChatUpdate({ id: chatId, member_permissions: msg.member_permissions });
    }
    try { deps.chatMembersCache?.delete?.(chatId); } catch (e) {}
    const infoOpen = deps.chatInfoModal && !deps.chatInfoModal.classList.contains('hidden');
    if (infoOpen && chatId === Number(deps.currentChatId || 0)) deps.openChatInfoModal?.();
    return true;
  }

  shellRoot.chatRolesUi = { createChatRolesUi, handleRealtimeMessage, roleRank };
})();
