(function () {
  'use strict';

  const root = window.BananzaApp = window.BananzaApp || {};
  const messagesRoot = root.messages = root.messages || {};

  function objectOrDefault(value) {
    return value && typeof value === 'object' ? value : {};
  }

  function createMessageRenderer(options = {}) {
    const opts = objectOrDefault(options);
    const doc = opts.document || document;
    const dom = objectOrDefault(opts.dom);
    const state = objectOrDefault(opts.state);
    const actions = objectOrDefault(opts.actions);
    const formatters = objectOrDefault(opts.formatters || root.formatters);
    const attachmentHelpers = objectOrDefault(opts.attachmentHelpers || root.attachments);
    const attachmentRenderer = objectOrDefault(opts.attachmentRenderer);
    const locationRenderer = objectOrDefault(opts.locationRenderer);
    const pollRenderer = objectOrDefault(opts.pollRenderer);
    const callCardRenderer = objectOrDefault(opts.callCardRenderer);
    const messageState = objectOrDefault(opts.messageState);
    const markdown = objectOrDefault(root.markdown);
    const t = typeof opts.t === 'function' ? opts.t : (key) => String(key || '');
    const esc = typeof opts.esc === 'function' ? opts.esc : (typeof formatters.esc === 'function' ? formatters.esc : (value) => String(value ?? ''));
    const formatDate = typeof opts.formatDate === 'function' ? opts.formatDate : (typeof formatters.formatDate === 'function' ? formatters.formatDate : (value) => String(value || ''));
    const formatTime = typeof opts.formatTime === 'function' ? opts.formatTime : (typeof formatters.formatTime === 'function' ? formatters.formatTime : (value) => String(value || ''));
    const messagesEl = dom.messagesEl || doc.getElementById('messages');
    const getCurrentUser = typeof state.getCurrentUser === 'function' ? state.getCurrentUser : () => null;
    const getCurrentChatId = typeof state.getCurrentChatId === 'function' ? state.getCurrentChatId : () => null;
    const isCompactView = typeof state.isCompactView === 'function' ? state.isCompactView : () => false;
    const contextConvertPendingMessageIds = state.contextConvertPendingMessageIds || new Set();
    const contextOriginalRestorePendingMessageIds = state.contextOriginalRestorePendingMessageIds || new Set();
    const grokImageRiskRetryPending = state.grokImageRiskRetryPending || new Set();
    const rememberDisplayedMessage = (...args) => messageState.rememberDisplayedMessage?.(...args);
    const forgetDisplayedMessage = (...args) => messageState.forgetDisplayedMessage?.(...args);
    const isMessageDisplayed = (...args) => Boolean(messageState.isMessageDisplayed?.(...args));
    const setLoadMoreAfterLoading = (...args) => actions.setLoadMoreAfterLoading?.(...args);
    const hideScrollDateIndicator = (...args) => actions.hideScrollDateIndicator?.(...args);
    const buildMessagesRootChildren = (...args) => actions.buildMessagesRootChildren?.(...args) || [];
    const normalizePinEvents = (...args) => actions.normalizePinEvents?.(...args) || [];
    const normalizePinEvent = (...args) => actions.normalizePinEvent?.(...args);
    const normalizeSystemEvents = (...args) => actions.normalizeSystemEvents?.(...args) || [];
    const normalizeSystemEvent = (...args) => actions.normalizeSystemEvent?.(...args);
    const jumpToPinnedMessage = (...args) => actions.jumpToPinnedMessage?.(...args);
    const filterNewMessages = (...args) => actions.filterNewMessages?.(...args) || [];
    const insertAtMessagesEnd = (...args) => actions.insertAtMessagesEnd?.(...args);
    const getMessagesLastContentChild = (...args) => actions.getMessagesLastContentChild?.(...args);
    const updateScrollBottomButton = (...args) => actions.updateScrollBottomButton?.(...args);
    const refreshScrollDateIndicator = (...args) => actions.refreshScrollDateIndicator?.(...args);
    const getRenderedMessageRows = (...args) => actions.getRenderedMessageRows?.(...args) || [];
    const updateHasMoreAfterFromChat = (...args) => actions.updateHasMoreAfterFromChat?.(...args);
    const setAvatarElementVisual = (...args) => actions.setAvatarElementVisual?.(...args);
    const applyOwnReadStateToMessage = (...args) => actions.applyOwnReadStateToMessage?.(...args);
    const isClientSideMessage = (...args) => Boolean(actions.isClientSideMessage?.(...args));
    const isSingleEmojiMessage = (...args) => Boolean(actions.isSingleEmojiMessage?.(...args));
    const isSingleCustomEmojiMessage = (...args) => Boolean(actions.isSingleCustomEmojiMessage?.(...args));
    const renderCustomEmojiHtml = (...args) => actions.renderCustomEmojiHtml?.(...args) || '';
    const canContextConvertMessage = (...args) => Boolean(actions.canContextConvertMessage?.(...args));
    const canRestoreContextOriginalMessage = (...args) => Boolean(actions.canRestoreContextOriginalMessage?.(...args));
    const canSaveMessageToNotes = (...args) => Boolean(actions.canSaveMessageToNotes?.(...args));
    const canForwardMessage = (...args) => Boolean(actions.canForwardMessage?.(...args));
    const canEditMessage = (...args) => Boolean(actions.canEditMessage?.(...args));
    const getReplyPreviewText = (...args) => actions.getReplyPreviewText?.(...args) || '';
    const getReplyQuoteText = (...args) => actions.getReplyQuoteText?.(...args) || '';
    const renderMessageText = (...args) => actions.renderMessageText?.(...args) || '';
    const renderReactions = (...args) => actions.renderReactions?.(...args) || '';
    const renderPinActionButton = (...args) => actions.renderPinActionButton?.(...args) || '';
    const deleteMessage = (...args) => actions.deleteMessage?.(...args);
    const bindTouchSafeButtonActivation = (...args) => actions.bindTouchSafeButtonActivation?.(...args);
    const setReplyFromRow = (...args) => actions.setReplyFromRow?.(...args);
    const copyMessageFromRow = (...args) => actions.copyMessageFromRow?.(...args);
    const setEditFromRow = (...args) => actions.setEditFromRow?.(...args);
    const bindContextConvertMessageButton = (...args) => actions.bindContextConvertMessageButton?.(...args);
    const bindContextOriginalRestoreButton = (...args) => actions.bindContextOriginalRestoreButton?.(...args);
    const showReactionPicker = (...args) => actions.showReactionPicker?.(...args);
    const openForwardMessageModal = (...args) => actions.openForwardMessageModal?.(...args);
    const saveMessageToNotes = (...args) => actions.saveMessageToNotes?.(...args);
    const togglePinFromRow = (...args) => actions.togglePinFromRow?.(...args);
    const retryGrokImageRiskPrompt = (...args) => actions.retryGrokImageRiskPrompt?.(...args);
    const handleMentionClick = (...args) => actions.handleMentionClick?.(...args);
    const scrollToMessage = (...args) => actions.scrollToMessage?.(...args);
    const jumpToSavedOriginal = (...args) => actions.jumpToSavedOriginal?.(...args);
    const isMobileComposerKeyboardOpen = (...args) => Boolean(actions.isMobileComposerKeyboardOpen?.(...args));
    const openImageViewer = (...args) => actions.openImageViewer?.(...args);
    const openMediaViewer = (...args) => actions.openMediaViewer?.(...args);
    const bindMediaPlaybackState = (...args) => actions.bindMediaPlaybackState?.(...args);
    const isNearBottom = (...args) => Boolean(actions.isNearBottom?.(...args));
    const captureScrollAnchor = (...args) => actions.captureScrollAnchor?.(...args);
    const restoreScrollAnchor = (...args) => actions.restoreScrollAnchor?.(...args);
    const saveCurrentScrollAnchor = (...args) => actions.saveCurrentScrollAnchor?.(...args);
    const scrollToBottom = (...args) => actions.scrollToBottom?.(...args);

    let imagePreviewResizeObserver = null;
    let imagePreviewHeightSyncBound = false;
    let imagePreviewAreaHeight = 0;
    let imagePreviewChatId = null;
    // Session-only intrinsic sizes avoid collapsing decoded previews on reopen.
    const imageIntrinsicSizes = new Map();

    function reserveKnownImageSizes(row) {
      row.querySelectorAll('.msg-image, .lp-image').forEach(img => {
        const source = img.getAttribute('src');
        if (!source) return;
        // Intrinsic attributes reserve the aspect ratio, not a fixed CSS height.
        if (img.classList.contains('lp-image')) img.style.height = 'auto';
        const remember = () => {
          if (!img.naturalWidth || !img.naturalHeight) return;
          const msg = row.__messageData;
          if (img.classList.contains('msg-image') && msg?.file_stored && !imageIntrinsicSizes.has(source)
              && (msg.previewDimensions?.src !== source || msg.previewDimensions?.width !== img.naturalWidth || msg.previewDimensions?.height !== img.naturalHeight)) {
            const previewDimensions = { src: source, width: img.naturalWidth, height: img.naturalHeight };
            window.messageCache?.patchMessage?.(msg.chat_id, msg.id, { previewDimensions })?.catch?.(() => {});
          }
          imageIntrinsicSizes.delete(source);
          imageIntrinsicSizes.set(source, { width: img.naturalWidth, height: img.naturalHeight });
          if (imageIntrinsicSizes.size > 256) imageIntrinsicSizes.delete(imageIntrinsicSizes.keys().next().value);
          img.setAttribute('width', String(img.naturalWidth));
          img.setAttribute('height', String(img.naturalHeight));
        };
        const stored = row.__messageData?.previewDimensions;
        const size = imageIntrinsicSizes.get(source) || (stored?.src === source ? stored : null);
        if (size) {
          img.setAttribute('width', String(size.width));
          img.setAttribute('height', String(size.height));
        }
        img.addEventListener('load', remember, { once: true });
        if (img.complete) remember();
      });
    }

    function syncImagePreviewHeight() {
      const height = messagesEl?.clientHeight || 0;
      if (!height) return;
      const chatId = getCurrentChatId();
      const previousHeight = imagePreviewChatId === chatId ? imagePreviewAreaHeight : height;
      imagePreviewAreaHeight = height;
      imagePreviewChatId = chatId;
      const limit = `${Math.max(1, Math.floor(height * 0.8))}px`;
      if (messagesEl.style.getPropertyValue('--image-preview-max-height') === limit) return;
      const hasImage = Boolean(messagesEl.querySelector('.single-image-message'));
      // A shrinking viewport moves the bottom before ResizeObserver runs.
      const wasAtBottom = previousHeight > height
        && messagesEl.scrollHeight - messagesEl.scrollTop - previousHeight <= 8;
      const atBottom = hasImage && (isNearBottom(8) || wasAtBottom);
      const anchor = hasImage && !atBottom ? captureScrollAnchor() : null;
      messagesEl.style.setProperty('--image-preview-max-height', limit);
      // ResizeObserver runs before paint. Compensate the new image geometry in
      // this turn so neither a displaced message nor the bottom button flashes.
      if (hasImage && getCurrentChatId() === chatId) {
        if (atBottom) scrollToBottom(true, false, { synchronous: true, chatId });
        else if (anchor) restoreScrollAnchor(anchor, 1, { chatId });
      }
    }

    function setupImagePreviewHeightSync() {
      if (!messagesEl) return;
      if (imagePreviewHeightSyncBound) return;
      syncImagePreviewHeight();
      imagePreviewHeightSyncBound = true;
      if (typeof window.ResizeObserver === 'function') {
        imagePreviewResizeObserver = new window.ResizeObserver(syncImagePreviewHeight);
        imagePreviewResizeObserver.observe(messagesEl);
      } else {
        window.addEventListener('resize', syncImagePreviewHeight);
      }
    }

    function resetReusableMessageRow(row) {
      if (!row) return;
      row.querySelectorAll('.location-card-map').forEach((mapEl) => {
        if (!mapEl.__leafletMap) return;
        try { mapEl.__leafletMap.remove(); } catch (e) {}
        delete mapEl.__leafletMap;
      });
      row.querySelectorAll('audio, video').forEach((media) => {
        try { media.pause?.(); } catch (e) {}
      });
      Array.from(row.attributes).forEach((attr) => {
        if (attr.name === 'class') return;
        row.removeAttribute(attr.name);
      });
      row.className = '';
      delete row.__messageData;
      delete row.__replyPayload;
      delete row.__voiceBootstrap;
      delete row.__voiceMessage;
      delete row.__outboxItem;
      delete row.__callRecordingProgress;
      delete row.__callRecordingCall;
      delete row.__autoScrollMediaToBottomOnLoad;
    }
    
    
    
    function withStableOutboxMedia(row, nextMsg) {
      const previous = row?.__messageData || {};
      const prepared = { ...(nextMsg || {}) };
      if (previous.client_file_url && !prepared.client_file_url && !prepared.file_stored) {
        prepared.client_file_url = previous.client_file_url;
      }
      if (previous.client_poster_url && !prepared.client_poster_url && !prepared.file_poster_available) {
        prepared.client_poster_url = previous.client_poster_url;
      }
      return prepared;
    }
    
    
    
    function replaceRenderedMessage(nextMsg, options = {}) {
      if (!nextMsg?.id) return false;
      const row = messagesEl.querySelector(`[data-msg-id="${nextMsg.id}"]`);
      if (!row) return false;
      const preserveAnchor = options.preserveAnchor?.messageId ? { ...options.preserveAnchor } : null;
      const restoreAttempts = Number(options.restoreAttempts || 2);
      const prepared = withStableOutboxMedia(row, nextMsg);
      if (row.querySelector('.msg-status.read')) prepared.is_read = true;
      const showName = Boolean(row.querySelector('.msg-sender'));
      createMessageEl(prepared, showName, { ...options, reuseRow: row, entering: false });
      rememberDisplayedMessage(prepared.id);
      if (preserveAnchor) {
        requestAnimationFrame(() => restoreScrollAnchor(preserveAnchor, restoreAttempts));
      }
      updateScrollBottomButton();
      return true;
    }
    
    
    
    function clearRenderedMessages({ resetDisplayed = true } = {}) {
      setLoadMoreAfterLoading(false);
      hideScrollDateIndicator({ immediate: true });
      messagesEl.replaceChildren(...buildMessagesRootChildren());
      if (resetDisplayed) {
        messageState.clearDisplayedMessages();
        messageState.clearDisplayedPinEvents();
        messageState.clearDisplayedSystemEvents?.();
      }
    }
    
    
    
    function getRenderedMessageIdList() {
      return Array.from(messagesEl.querySelectorAll('.msg-row[data-msg-id]'))
        .filter((row) => row.dataset.outbox !== '1')
        .map((row) => Number(row.dataset.msgId || 0));
    }
    
    
    
    function renderedMessageIdsMatch(msgs = []) {
      const domIds = getRenderedMessageIdList();
      const nextIds = (Array.isArray(msgs) ? msgs : []).map((msg) => Number(msg?.id || 0));
      return domIds.length > 0
        && domIds.length === nextIds.length
        && domIds.every((id, index) => id === nextIds[index]);
    }
    
    
    
    function pinEventIdKey(id) {
      const key = String(id ?? '').trim();
      return key || '';
    }
    
    
    
    function rememberPinEvent(id) {
      const key = pinEventIdKey(id);
      if (key) messageState.rememberDisplayedPinEvent(key);
    }
    
    
    
    function isPinEventDisplayed(id) {
      const key = pinEventIdKey(id);
      return key ? messageState.isPinEventDisplayed(key) : false;
    }



    function systemEventIdKey(id) {
      const key = String(id ?? '').trim();
      return key || '';
    }



    function rememberSystemEvent(id) {
      const key = systemEventIdKey(id);
      if (key) messageState.rememberDisplayedSystemEvent?.(key);
    }



    function isSystemEventDisplayed(id) {
      const key = systemEventIdKey(id);
      return key ? Boolean(messageState.isSystemEventDisplayed?.(key)) : false;
    }
    
    
    
    function filterNewPinEvents(events = []) {
      const seen = new Set();
      return normalizePinEvents(events).filter((event) => {
        const key = pinEventIdKey(event.id);
        if (!key || seen.has(key) || isPinEventDisplayed(key)) return false;
        seen.add(key);
        return true;
      });
    }



    function filterNewSystemEvents(events = []) {
      const seen = new Set();
      return normalizeSystemEvents(events).filter((event) => {
        const key = systemEventIdKey(event.id);
        if (!key || seen.has(key) || isSystemEventDisplayed(key)) return false;
        seen.add(key);
        return true;
      });
    }
    
    
    
    function timelineTimestamp(item) {
      const value = item?.created_at || item?.createdAt || '';
      const time = value ? Date.parse(/[zZ]$|[+\-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`) : NaN;
      return Number.isFinite(time) ? time : 0;
    }
    
    
    
    function buildTimelineItems(msgs = [], pinEvents = [], systemEvents = []) {
      msgs = (Array.isArray(msgs) ? msgs : []).map(msg => window.messageCache?.sanitizeMessage ? window.messageCache.sanitizeMessage(msg) : msg).filter(Boolean);
      pinEvents = pinEvents.filter(event => !window.messageCache?.isHidden?.(event.message_id));
      return [
        ...(Array.isArray(msgs) ? msgs : []).map((message) => ({ kind: 'message', message, created_at: message?.created_at })),
        ...normalizeSystemEvents(systemEvents).map((event) => ({ kind: 'system-event', event, created_at: event.created_at })),
        ...normalizePinEvents(pinEvents).map((event) => ({ kind: 'pin-event', event, created_at: event.created_at })),
      ].sort((a, b) => {
        const byTime = timelineTimestamp(a) - timelineTimestamp(b);
        if (byTime) return byTime;
        const order = { 'system-event': 0, message: 1, 'pin-event': 2 };
        if (a.kind !== b.kind) return (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
        const aId = Number(a.message?.id || a.event?.id || 0);
        const bId = Number(b.message?.id || b.event?.id || 0);
        return aId - bId;
      });
    }
    
    
    
    function renderPinSystemEvent(event) {
      const item = normalizePinEvent(event);
      if (!item || item.action !== 'pinned') return null;
      const row = document.createElement('div');
      row.className = 'pin-system-row';
      row.dataset.pinEventId = String(item.id);
      row.dataset.pinMessageId = String(item.message_id);
      row.dataset.chatId = String(item.chat_id);
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.title = t('Jump to pinned message');
      const actor = String(item.actor_name || t('Someone')).trim() || t('Someone');
      const preview = String(item.message_preview || t('Pinned message')).trim() || t('Pinned message');
      row.innerHTML = `
        <span class="pin-system-icon" aria-hidden="true">&#128204;</span>
        <span class="pin-system-copy">${esc(t('{name} pinned: {preview}', { name: actor, preview }))}</span>
      `;
      const jump = () => jumpToPinnedMessage({ chat_id: item.chat_id, message_id: item.message_id });
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        jump();
      });
      row.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        jump();
      });
      return row;
    }



    function systemEventText(event) {
      const actor = String(event.actor_name || t('Someone')).trim() || t('Someone');
      const target = String(event.target_user_name || t('Someone')).trim() || t('Someone');
      const metadata = event.metadata && typeof event.metadata === 'object' ? event.metadata : {};
      const isBot = Number(event.target_is_ai_bot || 0) !== 0;
      switch (event.event_type) {
        case 'foosball_result':
          return '⚽ ' + t(!metadata.finished ? 'Foosball ended without a result' : metadata.reason==='goals'
            ? '{actor} won at foosball · {score}' : '{actor} won at foosball by default · {score}',
            {actor,score:[metadata.home,metadata.away].join(' : ')});
        case 'billiards_result':
          return '🎱 ' + t(metadata.finished ? '{actor} won at pool · {mode}' : '{actor} ended the game without a result · {mode}', {
            actor, mode: t(metadata.rules === 'arcade' ? 'Arcade' : 'Classic')
          });
        case 'chat_created':
          return t('{actor} created the chat', { actor });
        case 'member_added':
          if (metadata.source === 'invite_link') {
            return t('{target} joined the chat by link', { target });
          }
          return isBot
            ? t('{actor} added bot {target}', { actor, target })
            : t('{actor} added {target}', { actor, target });
        case 'member_left':
          return t('{target} left the chat', { target });
        case 'member_removed':
          return isBot
            ? t('{actor} removed bot {target}', { actor, target })
            : t('{actor} removed {target}', { actor, target });
        case 'chat_renamed':
          return t('{actor} renamed the chat to {name}', { actor, name: metadata.new_name || '' });
        case 'chat_avatar_updated':
          return t('{actor} changed the chat avatar', { actor });
        case 'chat_avatar_removed':
          return t('{actor} removed the chat avatar', { actor });
        case 'chat_background_updated':
          return t('{actor} changed the chat background', { actor });
        case 'chat_background_removed':
          return t('{actor} removed the chat background', { actor });
        case 'chat_background_style_updated':
          return t('{actor} changed the chat background style', { actor });
        case 'chat_history_cleared':
          return t('{actor} cleared chat history', { actor });
        case 'member_role_changed':
          return metadata.role === 'admin'
            ? t('{actor} made {target} an admin', { actor, target })
            : t('{actor} removed admin rights from {target}', { actor, target });
        case 'chat_owner_changed':
          return metadata.source === 'auto'
            ? t('{target} is now the group owner', { target })
            : t('{actor} transferred group ownership to {target}', { actor, target });
        case 'chat_permissions_updated':
          return t('{actor} changed member permissions', { actor });
        default:
          return t('Chat event');
      }
    }



    function renderChatSystemEvent(event) {
      const item = normalizeSystemEvent(event);
      if (!item) return null;
      const row = document.createElement('div');
      const eventClass = String(item.event_type || 'event').replace(/[^a-z0-9_-]/gi, '_');
      row.className = `pin-system-row chat-system-row chat-system-row--${eventClass}`;
      row.dataset.systemEventId = String(item.id);
      row.dataset.chatId = String(item.chat_id);
      row.dataset.systemEventType = String(item.event_type || '');
      row.innerHTML = `
        <span class="pin-system-icon chat-system-icon" aria-hidden="true">&#9432;</span>
        <span class="pin-system-copy chat-system-copy">${esc(systemEventText(item))}</span>
      `;
      return row;
    }
    
    
    
    function buildMessagesFragment(msgs = [], pinEvents = [], systemEvents = [], options = {}) {
      const fragment = document.createDocumentFragment();
      let lastDate = null;
      let currentGroupBody = null;
      const items = buildTimelineItems(msgs, pinEvents, systemEvents);
    
      let prevMsg = null;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const createdAt = item.created_at;
        const msgDate = formatDate(createdAt);
        if (msgDate !== lastDate) {
          lastDate = msgDate;
          currentGroupBody = null;
          const sep = document.createElement('div');
          sep.className = 'date-separator';
          sep.dataset.dateIso = createdAt || '';
          sep.innerHTML = `<span>${msgDate}</span>`;
          fragment.appendChild(sep);
        }
    
        if (item.kind === 'pin-event') {
          if (isPinEventDisplayed(item.event?.id)) continue;
          const systemRow = renderPinSystemEvent(item.event);
          if (!systemRow) continue;
          currentGroupBody = null;
          fragment.appendChild(systemRow);
          rememberPinEvent(item.event.id);
          continue;
        }

        if (item.kind === 'system-event') {
          if (isSystemEventDisplayed(item.event?.id)) continue;
          const systemRow = renderChatSystemEvent(item.event);
          if (!systemRow) continue;
          currentGroupBody = null;
          fragment.appendChild(systemRow);
          rememberSystemEvent(item.event.id);
          continue;
        }
    
        const msg = item.message;
        if (isMessageDisplayed(msg?.id)) continue;
        const sameUser = prevMsg && prevMsg.user_id === msg.user_id && formatDate(prevMsg.created_at) === msgDate;
        const isOwn = msg.user_id === getCurrentUser().id;
        const useGroup = !isOwn || isCompactView();
        const startsGroup = useGroup && (!sameUser || !currentGroupBody);
        prevMsg = msg;
    
        if (startsGroup) {
          const { group, body } = createMessageGroup(msg, isOwn);
          currentGroupBody = body;
          fragment.appendChild(group);
        }
    
        const showName = useGroup && startsGroup;
        const existing = options.reusableRows?.get(Number(msg.id));
        const reuse = existing && Boolean(existing.querySelector('.msg-sender')) === Boolean(showName)
          && messageRenderSignature(existing.__messageData) === messageRenderSignature(msg);
        const el = reuse ? existing : createMessageEl(msg, showName, options);
        if (reuse) {
          el.__messageData = { ...msg };
          updateRowStatus(el);
          if (el.__autoScrollMediaToBottomOnLoad && options.mediaAutoScrollToBottom) {
            messageState.markPendingMediaBottomScroll(el);
          } else {
            clearPendingMediaBottomScroll(el);
          }
        }
        if (useGroup) {
          currentGroupBody.appendChild(el);
        } else {
          currentGroupBody = null;
          fragment.appendChild(el);
        }
        rememberDisplayedMessage(msg.id);
      }
    
      return fragment;
    }
    
    
    
    function messageRenderSignature(message) {
      // IndexedDB adds these owner keys; read receipts are updated separately.
      const { userId, chatId, is_read, previewDimensions, ...content } = message || {};
      return JSON.stringify(content, (_key, value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
      });
    }

    let renderedEvents = '';
    function replaceRenderedMessages(msgs = [], pinEvents = [], systemEvents = [], options = {}) {
      const events = JSON.stringify([pinEvents, systemEvents]);
      const reusableRows = options.preserveUnchangedRows
        ? new Map(Array.from(messagesEl.querySelectorAll('.msg-row[data-msg-id]:not([data-outbox="1"])'))
          .map(row => [Number(row.dataset.msgId), row]))
        : null;
      // Preserve the live tree, including decoded images, focus and playing media.
      if (reusableRows && renderedEvents === events && renderedMessageIdsMatch(msgs)
          && messagesEl.querySelectorAll('[data-pin-event-id], [data-system-event-id]').length === pinEvents.length + systemEvents.length) {
        const changes = [];
        let sameGroups = true;
        for (const msg of msgs) {
          const row = reusableRows.get(Number(msg.id));
          const old = row?.__messageData;
          if (!old || old.user_id !== msg.user_id || old.created_at !== msg.created_at
              || old.chat_id !== msg.chat_id || old.avatar_url !== msg.avatar_url || old.display_name !== msg.display_name) {
            sameGroups = false;
            break;
          }
          if (messageRenderSignature(old) !== messageRenderSignature(msg)) changes.push(msg);
          else if (old.is_read !== msg.is_read) {
            old.is_read = msg.is_read;
            updateRowStatus(row);
          }
        }
        if (sameGroups) {
          for (const changed of changes) replaceRenderedMessage(changed, options);
          return changes.length > 0;
        }
      }
      renderedEvents = events;
      messageState.clearDisplayedMessages();
      messageState.clearDisplayedPinEvents();
      messageState.clearDisplayedSystemEvents?.();
      messageState.clearPendingMediaBottomScrollRows();
      const fragment = buildMessagesFragment(Array.isArray(msgs) ? msgs : [], pinEvents, systemEvents, { ...options, reusableRows });
      messagesEl.replaceChildren(...buildMessagesRootChildren(fragment));
      updateScrollBottomButton();
      refreshScrollDateIndicator();
    }
    
    
    
    function primeAppendedMessageSideEffects(messages = []) {
      const list = Array.isArray(messages) ? messages : [];
      list.forEach((msg) => {
        try {
          if (window.messageCache) window.messageCache.upsertMessage(msg).catch(()=>{});
        } catch (e) {}
      });
      if (!actions.isLoadingMoreAfter() && list.length) updateHasMoreAfterFromChat(getCurrentChatId());
    }
    
    
    
    function appendTimelineItems(msgs = [], pinEvents = [], systemEvents = [], options = {}) {
      const messages = filterNewMessages(msgs);
      const events = filterNewPinEvents(pinEvents);
      const systemItems = filterNewSystemEvents(systemEvents);
      if (!events.length && !systemItems.length) {
        messages.forEach((message) => appendMessage(message, options));
        return;
      }
      const fragment = buildMessagesFragment(messages, events, systemItems, { ...options, entering: options.entering !== false });
      if (fragment.childNodes.length) {
        insertAtMessagesEnd(fragment);
        markPendingMediaBottomScrollForMessages(messages, Boolean(options.mediaAutoScrollToBottom));
        primeAppendedMessageSideEffects(messages);
        cleanupDuplicateDateSeparators();
        updateScrollBottomButton();
        refreshScrollDateIndicator();
      }
    }
    
    
    
    function appendPinEventIfVisible(event) {
      const item = normalizePinEvent(event);
      if (!item || item.action !== 'pinned' || Number(item.chat_id || 0) !== Number(getCurrentChatId() || 0)) return false;
      const wasNearBottom = isNearBottom(120);
      const anchor = wasNearBottom ? null : captureScrollAnchor();
      appendTimelineItems([], [item], []);
      if (wasNearBottom) {
        scrollToBottom(false, true);
      } else if (anchor?.messageId) {
        requestAnimationFrame(() => restoreScrollAnchor(anchor, 1));
        saveCurrentScrollAnchor(getCurrentChatId(), { force: true });
      }
      return true;
    }



    function appendSystemEventIfVisible(event) {
      const item = normalizeSystemEvent(event);
      if (!item || Number(item.chat_id || 0) !== Number(getCurrentChatId() || 0)) return false;
      const wasNearBottom = isNearBottom(120);
      const anchor = wasNearBottom ? null : captureScrollAnchor();
      appendTimelineItems([], [], [item]);
      if (wasNearBottom) {
        scrollToBottom(false, true);
      } else if (anchor?.messageId) {
        requestAnimationFrame(() => restoreScrollAnchor(anchor, 1));
        saveCurrentScrollAnchor(getCurrentChatId(), { force: true });
      }
      return true;
    }
    
    
    
    function isCurrentMessageRow(row) {
      if (!row?.isConnected) return false;
      const rowChatId = Number(row.__messageData?.chat_id || row.__messageData?.chatId || getCurrentChatId() || 0);
      return !rowChatId || rowChatId === Number(getCurrentChatId() || 0);
    }
    
    
    
    function messageHasDeferredMediaLayout(msg) {
      if (!msg || msg.is_video_note || msg.attachments?.length > 1) return false;
      return msg.file_type === 'image' || msg.file_type === 'video';
    }
    
    
    
    function clearPendingMediaBottomScroll(row) {
      if (!row) return;
      row.__autoScrollMediaToBottomOnLoad = false;
      messageState.clearPendingMediaBottomScroll(row);
    }
    
    
    
    let bottomFrame = 0;
    let saveAnchorFrame = 0;
    function noteMessageScrollUserIntent() {
      if (bottomFrame) cancelAnimationFrame(bottomFrame);
      bottomFrame = 0;
      messageState.noteMediaBottomAutoScrollUserIntent();
    }
    
    
    
    function scheduleMediaBottomScrollAnchorSave(chatId = getCurrentChatId()) {
      const targetChatId = Number(chatId || getCurrentChatId() || 0);
      if (!targetChatId) return;
      if (saveAnchorFrame) cancelAnimationFrame(saveAnchorFrame);
      saveAnchorFrame = requestAnimationFrame(() => {
        saveAnchorFrame = 0;
        if (targetChatId !== Number(getCurrentChatId()) || messageState.hasPendingMediaBottomScroll()) return;
        saveCurrentScrollAnchor(targetChatId, { force: true, allowPendingMedia: true });
      });
    }
    
    
    
    function settleDeferredMediaBottomScroll(chatId = getCurrentChatId()) {
      const targetChatId = Number(chatId || getCurrentChatId() || 0);
      if (!targetChatId) return;
      const guardOptions = { chatId: targetChatId, synchronous: true };
      if (bottomFrame) cancelAnimationFrame(bottomFrame);
      bottomFrame = requestAnimationFrame(() => {
        bottomFrame = 0;
        if (Number(getCurrentChatId()) !== targetChatId) return;
        scrollToBottom(true, true, guardOptions);
        scheduleMediaBottomScrollAnchorSave(targetChatId);
      });
    }
    
    
    
    function markPendingMediaBottomScroll(row, msg, enabled = false) {
      clearPendingMediaBottomScroll(row);
      if (!enabled || !messageHasDeferredMediaLayout(msg)) return;
      row.__autoScrollMediaToBottomOnLoad = true;
      messageState.markPendingMediaBottomScroll(row);
    }
    
    
    
    function markPendingMediaBottomScrollForMessages(messages = [], enabled = false) {
      if (!enabled) return;
      const list = Array.isArray(messages) ? messages : [];
      list.forEach((msg) => {
        if (!messageHasDeferredMediaLayout(msg)) return;
        const row = messagesEl.querySelector(`.msg-row[data-msg-id="${Number(msg.id || 0)}"]`);
        if (row) markPendingMediaBottomScroll(row, msg, true);
      });
    }
    
    
    
    function cancelPendingMediaBottomScrollIfNeeded() {
      if (!messageState.pendingMediaBottomScrollRows.size || isNearBottom(8)) return;
      if (Date.now() - messageState.getMediaBottomAutoScrollUserIntentAt() > 450) return;
      for (const row of messageState.getPendingMediaBottomScrollRows()) {
        clearPendingMediaBottomScroll(row);
      }
      scheduleMediaBottomScrollAnchorSave();
    }
    
    
    
    function createMessageGroup(msg, isOwn) {
      const group = document.createElement('div');
      group.className = 'msg-group';
      group.dataset.userId = msg.user_id;
      const isChatShotMessage = String(msg.ai_bot_kind || '').toLowerCase() === 'chatshot';
      const avatarColor = isOwn ? (getCurrentUser().avatar_color || '#65aadd') : (msg.avatar_color || '#65aadd');
      const avatarUrl = isChatShotMessage ? '' : (isOwn ? getCurrentUser().avatar_url : msg.avatar_url);
      const name = isChatShotMessage ? 'chatShot' : (isOwn ? getCurrentUser().display_name : msg.display_name);
      const isAiBot = !isOwn && (Number(msg.is_ai_bot) !== 0 || Number(msg.ai_bot_id) > 0 || Number(msg.ai_generated) > 0);
      const mentionToken = isAiBot ? (msg.ai_bot_mention || msg.username) : (isOwn ? getCurrentUser().username : msg.username);
      const avatar = document.createElement('div');
      avatar.className = 'msg-group-avatar';
      avatar.setAttribute('role', 'button');
      avatar.tabIndex = 0;
      avatar.title = name || '';
      avatar.dataset.userId = String(Number(msg.user_id) || 0);
      avatar.dataset.displayName = name || '';
      avatar.dataset.username = isOwn ? (getCurrentUser().username || '') : (msg.username || '');
      avatar.dataset.mentionToken = mentionToken || '';
      avatar.dataset.isAiBot = isAiBot ? '1' : '0';
      avatar.dataset.avatarColor = avatarColor || '';
      avatar.dataset.avatarUrl = avatarUrl || '';
      avatar.dataset.profileStatusKey = isAiBot ? '' : (isOwn ? (getCurrentUser().profile_status_key || '') : (msg.profile_status_key || ''));
      avatar.dataset.profileStatusText = isAiBot ? '' : (isOwn ? (getCurrentUser().profile_status_text || '') : (msg.profile_status_text || ''));
      setAvatarElementVisual(avatar, {
        name: name || '',
        color: avatarColor,
        avatarUrl: avatarUrl || '',
        fallbackText: isChatShotMessage ? '\ud83c\udf4c' : '',
      });
      group.appendChild(avatar);
      const body = document.createElement('div');
      body.className = 'msg-group-body';
      group.appendChild(body);
      return { group, body };
    }
    
    
    
    function renderLiveVoiceCard(msg) {
      const meta = msg.live_voice_meta;
      const id = Number(msg.id);
      // Older cached messages only carry the original summary in msg.text.
      const legacy = !meta && String(msg.text || '').match(/^🎙 (.+) · (.+) · (\d+:\d\d)$/);
      const caller = meta ? meta.caller : (legacy ? legacy[1] : msg.text);
      const duration = meta
        ? Math.floor(meta.duration / 60) + ':' + String(meta.duration % 60).padStart(2, '0')
        : (legacy ? legacy[3] : '');
      const bars = meta?.waveform;
      let wave = '<span class="lv-wave-empty" aria-hidden="true"></span>';
      if (Array.isArray(bars) && bars.length === 48 && bars.every(Number.isFinite)) {
        const path = bars.map((value, i) => {
          const height = Math.round(Math.min(100, Math.max(0, value)) * 0.29);
          return `M${i * 5 + 2.5} ${16 - height / 2}v${height}`;
        }).join('');
        wave = `<svg class="lv-wave" viewBox="0 0 240 32" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="lv-gradient-${id}" gradientUnits="userSpaceOnUse" x2="240">
            <stop offset="0"/><stop offset=".5"/><stop offset="1"/>
          </linearGradient></defs>
          <path d="${path}" stroke="url(#lv-gradient-${id})" stroke-width="3" stroke-linecap="round" fill="none"/>
        </svg>`;
      }
      return `<details class="lv-card" data-live-mid="${id}">
        <summary>
          <strong class="lv-card-title"><svg viewBox="0 0 20 20" aria-hidden="true"><path fill="currentColor" d="M9 1Q10 -1 11 1Q12.5 7.5 19 9Q21 10 19 11Q12.5 12.5 11 19Q10 21 9 19Q7.5 12.5 1 11Q-1 10 1 9Q7.5 7.5 9 1Z"/></svg>${esc(t('lv_card'))}</strong>
          <span class="lv-card-rhythm">${wave}<span class="lv-card-duration">${esc(duration)}</span></span>
          <span class="lv-card-meta"><span class="lv-card-caller" data-i18n-skip>${esc(caller || '')}</span>
            <span class="lv-card-toggle">${esc(t('lv_cardTranscript'))}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
          </span>
        </summary>
        <div class="lv-body"></div>
      </details>`;
    }

    function renderMessages(msgs, pinEvents = [], systemEvents = []) {
      const existingFirst = messagesEl.querySelector('.date-separator, .pin-system-row, .msg-row, .msg-group');
      const fragment = buildMessagesFragment(msgs, pinEvents, systemEvents);
      if (existingFirst) messagesEl.insertBefore(fragment, existingFirst);
      else insertAtMessagesEnd(fragment);
      updateScrollBottomButton();
      refreshScrollDateIndicator();
    }
    
    
    
    function appendMessage(msg, options = {}) {
      if (window.messageCache?.isHidden?.(msg?.id)) return null;
      msg = window.messageCache?.sanitizeMessage?.(msg) || msg;
      if (isMessageDisplayed(msg?.id)) {
        return messagesEl.querySelector(`.msg-row[data-msg-id="${msg.id}"]`);
      }
      const msgDate = formatDate(msg.created_at);
      const isOwn = msg.user_id === getCurrentUser().id;
      const useGroup = !isOwn || isCompactView();
      let lastChild = getMessagesLastContentChild();
    
      // Date separator: compare against last separator in DOM
      const seps = messagesEl.querySelectorAll('.date-separator');
      const lastSepDate = seps.length ? seps[seps.length - 1].textContent.trim() : null;
      if (lastSepDate !== msgDate) {
        const sep = document.createElement('div');
        sep.className = 'date-separator';
        sep.dataset.dateIso = msg.created_at || '';
        sep.innerHTML = `<span>${msgDate}</span>`;
        insertAtMessagesEnd(sep);
        lastChild = null;
      }
    
      // Check if we can append to existing group
      let sameGroup = false;
      let groupBody = null;
      if (useGroup && lastChild && lastChild.classList.contains('msg-group') && +lastChild.dataset.userId === msg.user_id) {
        sameGroup = true;
        groupBody = lastChild.querySelector('.msg-group-body');
      }
    
      if (useGroup && (!sameGroup || !groupBody)) {
        const { group, body } = createMessageGroup(msg, isOwn);
        groupBody = body;
        sameGroup = false;
        insertAtMessagesEnd(group);
      }
    
      const showName = useGroup && !sameGroup;
      const renderOptions = { ...options, entering: options.entering !== false };
      const el = createMessageEl(msg, showName, renderOptions);
    
      if (useGroup) {
        groupBody.appendChild(el);
      } else {
        insertAtMessagesEnd(el);
      }
      rememberDisplayedMessage(msg.id);
      try {
        if (window.messageCache) window.messageCache.upsertMessage(msg).catch(()=>{});
      } catch (e) {}
      if (!actions.isLoadingMoreAfter()) updateHasMoreAfterFromChat(getCurrentChatId());
      updateScrollBottomButton();
      refreshScrollDateIndicator();
    }
    
    
    
    function createMessageEl(msg, showName = true, options = {}) {
      msg = window.messageCache?.sanitizeMessage?.(msg) || msg;
      if (String(msg?.ai_bot_kind || '').toLowerCase() === 'chatshot') {
        msg = { ...msg, display_name: 'chatShot', avatar_url: '', avatar_color: msg.avatar_color || '#f4c542' };
      }
      applyOwnReadStateToMessage(msg, msg?.chat_id || msg?.chatId || getCurrentChatId());
      const isOwn = msg.user_id === getCurrentUser().id;
      const isClientMessage = isClientSideMessage(msg);
      const normalizedPoll = pollRenderer.normalizePoll(msg?.poll);
      const isLocationMessage = Boolean(!msg.is_deleted && msg.location);
      const isPulsePollMessage = Boolean(!msg.is_deleted && normalizedPoll && pollRenderer.isPulsePoll(normalizedPoll));
      const isMediaMessage = Boolean(
        !msg.is_deleted &&
        msg.file_id &&
        ['image', 'audio', 'video', 'document'].includes(msg.file_type)
      );
      const isEmojiOnly = Boolean(
        !msg.is_deleted &&
        !msg.poll &&
        !msg.is_voice_note &&
        !msg.file_id &&
        !msg.location &&
        !msg.forwarded_from_display_name &&
        !msg.reply_to_id &&
        msg.text &&
        !(msg.previews && msg.previews.length) &&
        isSingleEmojiMessage(msg.text)
      );
      const isPollMessage = Boolean(!msg.is_deleted && msg.poll);
      const isCallMessage = Boolean(!msg.is_deleted && (msg.call || msg.call_message || msg.is_call_message));
      const isCallTranscriptMessage = Boolean(!msg.is_deleted && (msg.call_transcript_run || msg.is_call_transcript_message));
      const isCallArtifactMessage = Boolean(!msg.is_deleted && (msg.call_artifact_batch || msg.is_call_artifact_message));
      const row = options.reuseRow && options.reuseRow.nodeType === 1
        ? options.reuseRow
        : document.createElement('div');
      if (options.reuseRow === row) resetReusableMessageRow(row);
      row.className = `msg-row ${isOwn ? 'own' : 'other'}${isEmojiOnly ? ' emoji-only-message' : ''}${isMediaMessage ? ' media-message' : ''}${isLocationMessage ? ' location-message' : ''}${isPollMessage ? ' poll-message' : ''}${isCallMessage ? ' call-message' : ''}${isCallTranscriptMessage ? ' call-transcript-message' : ''}${isCallArtifactMessage ? ' call-artifact-message' : ''}`;
      if (options.entering) {
        row.classList.add('entering');
        row.addEventListener('animationend', () => row.classList.remove('entering'), { once: true });
      }
      if (contextConvertPendingMessageIds.has(Number(msg.id || 0))) row.classList.add('context-convert-pending');
      row.dataset.msgId = msg.id;
      if (msg.client_id) row.dataset.clientId = msg.client_id;
      if (isClientMessage) row.dataset.outbox = '1';
      row.dataset.date = formatDate(msg.created_at);
      row.dataset.userId = msg.user_id;
      row.__messageData = { ...msg };
      markPendingMediaBottomScroll(row, msg, Boolean(options.mediaAutoScrollToBottom));
      row.__replyPayload = {
        attachments: root.attachments?.getMessageAttachments(msg) || [],
        id: msg.id,
        display_name: isOwn ? getCurrentUser().display_name : msg.display_name,
        text: getReplyPreviewText(msg),
        is_voice_note: Boolean(msg.is_voice_note),
        is_video_note: Boolean(msg.is_video_note),
        is_location: Boolean(msg.location),
        location: msg.location || null,
        ai_bot_id: Number(msg.ai_bot_id) || 0,
        ai_bot_mention: msg.ai_bot_mention || '',
        ai_bot_provider: msg.ai_bot_provider || '',
        ai_bot_kind: msg.ai_bot_kind || '',
        ai_bot_image_risk_filter_enabled: msg.ai_bot_image_risk_filter_enabled ?? true,
      };
      row.__voiceBootstrap = {
        id: msg.id,
        is_voice_note: !!msg.is_voice_note,
        voice_duration_ms: msg.voice_duration_ms || null,
        transcription_status: msg.transcription_status || 'idle',
        transcription_text: msg.transcription_text || '',
        transcription_provider: msg.transcription_provider || '',
        transcription_model: msg.transcription_model || '',
        transcription_error: msg.transcription_error || '',
      };
    
      let html = '';
    
      html += '<div class="msg-content">';
    
      // Sender name (first in group)
      if (showName && (!isOwn || isCompactView())) {
        const nameColor = isOwn ? (getCurrentUser().avatar_color || '#65aadd') : (msg.avatar_color || '#65aadd');
        const nameText = isOwn ? getCurrentUser().display_name : msg.display_name;
        html += `<div class="msg-sender" style="--msg-sender-color:${nameColor}">${esc(nameText)}</div>`;
      }
    
      html += '<div class="msg-bubble">';
    
      if (msg.is_deleted) {
        html += `<span class="msg-deleted">Message deleted</span>`;
      } else {
        if (msg.saved_from_message_id) {
          const savedName = (msg.saved_from_display_name || '').trim() || 'Unknown';
          html += `<button type="button" class="msg-saved-origin" data-origin-id="${Number(msg.saved_from_message_id) || 0}">
            <span>\u0421\u043e\u0445\u0440\u0430\u043d\u0435\u043d\u043e \u043e\u0442 ${esc(savedName)}</span>
            <strong>\u041a \u043e\u0440\u0438\u0433\u0438\u043d\u0430\u043b\u0443</strong>
          </button>`;
        }
    
        if (msg.forwarded_from_display_name) {
          html += `<div class="msg-forwarded">\u041f\u0435\u0440\u0435\u0441\u043b\u0430\u043d\u043e \u043e\u0442 ${esc(msg.forwarded_from_display_name)}</div>`;
        }
    
        if (msg.reply_hidden) html += `<div class="msg-reply-hidden">${esc(t('Message unavailable'))}</div>`;
        // Reply reference
        if (msg.reply_to_id && msg.reply_display_name) {
          const replyText = getReplyQuoteText(msg);
          html += `<div class="msg-reply" data-reply-id="${msg.reply_to_id}">
            ${root.attachments?.renderAttachmentThumbnails(msg.reply_attachments || [], { is_voice_note: msg.reply_is_voice_note, note_kind: msg.reply_note_kind }) || ''}
            <div class="msg-reply-name">${esc(msg.reply_display_name)}</div>
            <div class="msg-reply-text">${esc(replyText)}</div>
          </div>`;
        }
    
        // File attachment
        if (msg.file_id && (msg.file_stored || msg.client_file_url)) {
          html += attachmentRenderer.renderFileAttachment(msg);
        }

        if (msg.location) {
          html += locationRenderer.renderLocationCard?.(msg) || '';
        }
    
        if (isCallMessage) {
          html += callCardRenderer.renderCallMessageCard(msg);
        }
    
        if (isCallTranscriptMessage) {
          html += callCardRenderer.renderCallTranscriptRunCard(msg);
        }
    
        if (isCallArtifactMessage) {
          html += callCardRenderer.renderCallArtifactBatchCard(msg);
        }
    
        if (msg.ai_notice_type === 'live_voice' && !msg.is_deleted) {
          html += renderLiveVoiceCard(msg);
        }
        // Text
        if (msg.ai_notice_type !== 'live_voice' && msg.text && !isCallMessage && !isCallTranscriptMessage && !isCallArtifactMessage) {
          const hasBlockFormatting = Boolean(markdown.render?.(msg.text).hasBlockFormatting);
          const textClasses = (isPulsePollMessage ? 'msg-text poll-question-block' : 'msg-text')
            + (hasBlockFormatting ? ' markdown-content' : '');
          const textHtml = isEmojiOnly && isSingleCustomEmojiMessage(msg.text)
            ? renderCustomEmojiHtml(msg.text.trim(), { large: true })
            : (isEmojiOnly ? esc(msg.text.trim()) : renderMessageText(msg.text, msg.mentions));
          html += `<div class="${textClasses}">${textHtml}</div>`;
        }
    
        if (msg.ai_notice_type === 'grok_image_risk' && msg.reply_to_id) {
          const pending = grokImageRiskRetryPending.has(Number(msg.id || 0));
          html += `<div class="grok-risk-notice-actions">
            <button type="button" class="grok-risk-retry-btn weather-action-btn${pending ? ' is-pending' : ''}" data-grok-risk-retry="${Number(msg.id) || 0}"${pending ? ' disabled' : ''}>${esc(t('Send again'))}</button>
          </div>`;
        }
    
        if (msg.poll) {
          html += pollRenderer.renderPollCard(msg);
        }
    
        // Link previews
        if (msg.previews && msg.previews.length > 0) {
          for (const p of msg.previews) {
            html += attachmentRenderer.renderLinkPreview(p);
          }
        }
    
        // Delete button (inside bubble)
          if (!isClientMessage && !isCallMessage && !isCallTranscriptMessage && !isCallArtifactMessage && (isOwn || getCurrentUser().is_admin)) {
            html += `<button class="msg-delete-btn" data-id="${msg.id}" title="${esc(t('Delete for everyone'))}">\ud83d\uddd1</button>`;
          }
      }
    
      // Client-side status overrides server read icons when present
      let statusIcon = '';
      if (isOwn && !msg.is_deleted) {
        if (msg.client_status) {
          const isFailedStatus = String(msg.client_status || '').toLowerCase() === 'failed';
          statusIcon = `<span class="msg-status ${isFailedStatus ? 'failed' : 'sending'}">${isFailedStatus ? '!' : '\u23f3'}</span>`;
        }
        else statusIcon = `<span class="msg-status${msg.is_read ? ' read' : ''}">${msg.is_read ? '\u2713\u2713' : '\u2713'}</span>`;
      }
      const editedIcon = !msg.is_deleted && msg.edited_at ? '<span class="msg-edited" title="Edited">\u270e</span>' : '';
      const reactionsHtml = (!msg.is_deleted && msg.reactions && msg.reactions.length > 0)
        ? `<div class="msg-reactions">${renderReactions(msg.reactions)}</div>` : '<div></div>';
      html += `<div class="msg-footer">${reactionsHtml}<span class="msg-time">${statusIcon}${editedIcon}${formatTime(msg.created_at)}</span></div>`;
    
      // Message action icons are shown on hover/focus and can be pinned by tapping the message.
      if (!msg.is_deleted && !isClientMessage) {
        html += '<div class="msg-actions">';
        html += `<button class="msg-hide-btn" title="${esc(t('Delete for me'))}" aria-label="${esc(t('Delete for me'))}"><span class="ui-icon-legacy" aria-hidden="true">&#128465;</span><span class="ui-glyph" data-icon="eye-off" aria-hidden="true"></span></button>`;
        html += `<button class="msg-select-btn" title="${esc(t('Select message'))}" aria-label="${esc(t('Select message'))}" aria-pressed="false"><span class="ui-icon-legacy" aria-hidden="true">&#9745;</span><span class="ui-glyph" data-icon="check" aria-hidden="true"></span></button>`;
        html += '<button class="msg-copy-btn" title="\u041a\u043e\u043f\u0438\u0440\u043e\u0432\u0430\u0442\u044c">\u29c9</button>';
        html += '<button class="msg-reply-btn" title="Reply">\u21a9</button>';
        if (canEditMessage(msg)) html += '<button class="msg-edit-btn" title="Edit">\u270f\ufe0f</button>';
        if (canContextConvertMessage(msg)) html += `<button class="msg-context-convert-btn${contextConvertPendingMessageIds.has(Number(msg.id || 0)) ? ' is-pending' : ''}" title="Transform with AI">\ud83c\udf4c</button>`;
        if (canRestoreContextOriginalMessage(msg)) html += `<button class="msg-restore-original-btn${contextOriginalRestorePendingMessageIds.has(Number(msg.id || 0)) ? ' is-pending' : ''}" title="${esc(t('Restore original'))}" aria-label="${esc(t('Restore original'))}">&#8634;</button>`;
        if (canSaveMessageToNotes(msg)) html += '<button class="msg-save-note-btn" title="\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u0432 \u0437\u0430\u043c\u0435\u0442\u043a\u0438">\ud83d\udcdd</button>';
        if (canForwardMessage(msg)) html += '<button class="msg-forward-btn" title="Forward">\ud83d\udce4</button>';
        html += '<button class="msg-react-btn" title="React">\ud83d\ude42</button>';
        html += '</div>';
      }
      html += '</div>'; // msg-bubble
      html += '</div>'; // msg-content
    
      row.innerHTML = html;
      reserveKnownImageSizes(row);
      // Persist client_status on row for CSS/logic; apply class for failed state so retry button can be overlayed
      if (msg.client_status) row.dataset.clientStatus = msg.client_status;
      if (msg.client_status && String(msg.client_status || '').toLowerCase() === 'failed') row.classList.add('client-failed');
      if (msg.client_status && String(msg.client_status || '').toLowerCase() !== 'failed') row.classList.add('client-sending');
      const actionsEl = row.querySelector('.msg-actions');
      if (actionsEl && !row.querySelector('.msg-pin-btn')) {
        const pinWrap = document.createElement('span');
        pinWrap.innerHTML = renderPinActionButton(msg);
        const pinButton = pinWrap.firstElementChild;
        if (pinButton) actionsEl.insertBefore(pinButton, actionsEl.querySelector('.msg-react-btn'));
      }
    
      // Event listeners
      for (const [selector,action] of [['.msg-hide-btn','hideMessage'],['.msg-select-btn','toggleMessageSelection']]) {
        const button=row.querySelector(selector);
        if(button)bindTouchSafeButtonActivation(button,({event})=>{event?.stopPropagation?.();actions[action]?.(msg.id);});
      }
      const deleteBtn = row.querySelector('.msg-delete-btn');
      if (deleteBtn) {
        deleteBtn.addEventListener('click', (e) => { e.stopPropagation(); deleteMessage(msg.id); });
      }
    
      const replyBtn = row.querySelector('.msg-reply-btn');
      if (replyBtn) {
        bindTouchSafeButtonActivation(replyBtn, ({ event }) => {
          event?.stopPropagation?.();
          setReplyFromRow(row);
        });
      }
    
      const copyBtn = row.querySelector('.msg-copy-btn');
      if (copyBtn) {
        copyBtn.addEventListener('mousedown', (e) => e.preventDefault());
        copyBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await copyMessageFromRow(row);
        });
      }
    
      const editBtn = row.querySelector('.msg-edit-btn');
      if (editBtn) {
        bindTouchSafeButtonActivation(editBtn, ({ event }) => {
          event?.stopPropagation?.();
          setEditFromRow(row);
        });
      }
    
      const contextConvertBtn = row.querySelector('.msg-context-convert-btn');
      if (contextConvertBtn) bindContextConvertMessageButton(contextConvertBtn, row);
    
      const restoreOriginalBtn = row.querySelector('.msg-restore-original-btn');
      if (restoreOriginalBtn) bindContextOriginalRestoreButton(restoreOriginalBtn, row);
    
      const reactBtn = row.querySelector('.msg-react-btn');
      if (reactBtn) {
        bindTouchSafeButtonActivation(reactBtn, ({ event, startKeyboardOpen }) => {
          event?.stopPropagation?.();
          const keepComposerFocus = Boolean(state.getReactionPickerKeepKeyboard?.() || startKeyboardOpen || isMobileComposerKeyboardOpen());
          showReactionPicker(row, reactBtn, { source: 'actions', keepComposerFocus });
        });
      }
    
      const forwardBtn = row.querySelector('.msg-forward-btn');
      if (forwardBtn) {
        forwardBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openForwardMessageModal(row.__messageData);
        });
      }
    
      const saveNoteBtn = row.querySelector('.msg-save-note-btn');
      if (saveNoteBtn) {
        saveNoteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          saveMessageToNotes(row.__messageData, saveNoteBtn);
        });
      }
    
      pollRenderer.bindPollControls(row);
      locationRenderer.bindLocationCards?.(row, msg);
      callCardRenderer.bindCallMessageControls(row);
      callCardRenderer.bindCallTranscriptMessageControls(row);
      callCardRenderer.bindCallArtifactMessageControls(row);
      pollRenderer.hydratePulseInlineVoters(row);
    
      const pinBtn = row.querySelector('.msg-pin-btn');
      if (pinBtn) {
        pinBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          togglePinFromRow(row);
        });
      }
    
      const retryBtn = row.querySelector('.msg-retry-btn');
      if (retryBtn) {
        retryBtn.addEventListener('click', (e) => { e.stopPropagation(); actions.retrySend(row); });
      }
    
      const grokRiskRetryBtn = row.querySelector('.grok-risk-retry-btn');
      if (grokRiskRetryBtn) {
        grokRiskRetryBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          retryGrokImageRiskPrompt(row, grokRiskRetryBtn);
        });
      }
    
      row.querySelectorAll('.mention-link').forEach((btn) => {
        btn.addEventListener('click', (e) => handleMentionClick(e, btn));
      });

      row.querySelectorAll('.markdown-spoiler').forEach((spoiler) => {
        const setSpoilerRevealed = (revealed) => {
          spoiler.classList.toggle('is-revealed', revealed);
          spoiler.setAttribute('aria-expanded', revealed ? 'true' : 'false');
          spoiler.setAttribute('aria-label', t(revealed ? 'Hide spoiler' : 'Show spoiler'));
        };
        const toggleSpoiler = (event) => {
          event?.stopPropagation?.();
          setSpoilerRevealed(!spoiler.classList.contains('is-revealed'));
        };
        const getSpoilerLink = (target) => {
          const link = target?.closest?.('a');
          return link && spoiler.contains(link) ? link : null;
        };
        spoiler.addEventListener('click', (event) => {
          if (getSpoilerLink(event.target)) {
            if (!spoiler.classList.contains('is-revealed')) {
              event.preventDefault();
              event.stopPropagation();
              setSpoilerRevealed(true);
            }
            return;
          }
          toggleSpoiler(event);
        });
        spoiler.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          if (getSpoilerLink(event.target)) {
            if (!spoiler.classList.contains('is-revealed')) {
              event.preventDefault();
              event.stopPropagation();
              setSpoilerRevealed(true);
            }
            return;
          }
          event.preventDefault();
          toggleSpoiler(event);
        });
      });

      // (react button handled via delegation on messagesEl)
    
      // Click reply quote to scroll to original message
      const replyQuote = row.querySelector('.msg-reply');
      if (replyQuote) {
        replyQuote.style.cursor = 'pointer';
        replyQuote.addEventListener('click', () => scrollToMessage(+replyQuote.dataset.replyId));
      }
    
      const savedOrigin = row.querySelector('.msg-saved-origin');
      if (savedOrigin) {
        savedOrigin.addEventListener('click', (e) => {
          e.stopPropagation();
          jumpToSavedOriginal(row.__messageData);
        });
      }
    
      const album = row.querySelector('.msg-album');
      const albumTiles = [...row.querySelectorAll('.msg-album-tile')];
      const albumMore = row.querySelector('.msg-album-more');
      const albumMoreTile = albumMore?.closest('.msg-album-tile');
      const albumMoreLabel = albumMoreTile?.getAttribute('aria-label');
      const albumCollapse = row.querySelector('.msg-album-collapse');
      function setAlbumExpanded(expanded) {
        const anchor = captureScrollAnchor();
        album?.classList.toggle('is-expanded', expanded);
        albumTiles.forEach((tile, index) => { tile.hidden = !expanded && index >= 4; });
        if (albumMore) albumMore.hidden = expanded;
        if (albumCollapse) albumCollapse.hidden = !expanded;
        if (albumMoreTile) {
          const file = row.__messageData?.attachments?.[Number(albumMoreTile.dataset.attachmentIndex)];
          albumMoreTile.setAttribute('aria-expanded', String(expanded));
          albumMoreTile.setAttribute('aria-label', expanded ? file?.file_name || '' : albumMoreLabel);
        }
        if (anchor) requestAnimationFrame(() => restoreScrollAnchor(anchor, 1));
      }
      albumCollapse?.addEventListener('click', event => {
        event.stopPropagation();
        setAlbumExpanded(false);
        albumMoreTile?.focus({ preventScroll: true });
      });
      albumTiles.forEach(tile => {
        tile.addEventListener('click', event => {
          event.stopPropagation();
          if (Date.now() < (row.__suppressMediaClickUntil || 0)) return;
          if (tile === albumMoreTile && !album?.classList.contains('is-expanded')) {
            setAlbumExpanded(true);
            return;
          }
          const file = row.__messageData?.attachments?.[Number(tile.dataset.attachmentIndex)];
          if (file) openMediaViewer(attachmentHelpers.getAttachmentPreviewUrl(file), file.file_type);
        });
        if (tile.querySelector('img')) tile.querySelector('img').draggable = false;
        tile.querySelector('img')?.addEventListener('error', event => { event.target.hidden = true; });
      });
      if (msg.attachments?.length > 1) row.classList.add('album-message');
      const img = row.querySelector('.msg-image');
      if (img) {
        img.draggable = false;
        let imageLayoutHandled = false;
        let imageLayoutRetryFrame = 0;
        const updateImageLayout = () => {
          const singleImage = !row.classList.contains('album-message');
          row.classList.toggle('single-image-message', singleImage);
          if (singleImage) setupImagePreviewHeightSync();
          const width = img.naturalWidth || Number(img.getAttribute('width'));
          const height = img.naturalHeight || Number(img.getAttribute('height'));
          if (width && height) {
            row.classList.toggle('wide-media-message', width >= height);
          }
        };
        // Apply preview sizing before mounting, including cached images whose
        // load finalizer otherwise runs a frame after the chat becomes visible.
        updateImageLayout();
        const finalizeImageLayout = () => {
          if (row.querySelector('.msg-image') !== img) return;
          if (!row.isConnected) {
            if (imageLayoutRetryFrame) return;
            imageLayoutRetryFrame = requestAnimationFrame(() => {
              imageLayoutRetryFrame = 0;
              if (row.isConnected) finalizeImageLayout();
            });
            return;
          }
          if (imageLayoutHandled) return;
          imageLayoutHandled = true;
          if (!isCurrentMessageRow(row)) {
            clearPendingMediaBottomScroll(row);
            return;
          }
          const rowChatId = Number(row.__messageData?.chat_id || row.__messageData?.chatId || getCurrentChatId() || 0);
          const shouldAutoScroll = Boolean(row.__autoScrollMediaToBottomOnLoad);
          const anchor = !shouldAutoScroll && !isNearBottom(8) ? captureScrollAnchor() : null;
          updateImageLayout();
          if (anchor) requestAnimationFrame(() => restoreScrollAnchor(anchor, 1));
          clearPendingMediaBottomScroll(row);
          if (shouldAutoScroll) settleDeferredMediaBottomScroll(rowChatId);
          else scheduleMediaBottomScrollAnchorSave(rowChatId);
        };
        img.addEventListener('dragstart', (e) => e.preventDefault());
        img.addEventListener('click', (e) => {
          if (Date.now() < (row.__suppressMediaClickUntil || 0)) {
            e.preventDefault();
            e.stopPropagation();
            row.__suppressMediaClickUntil = 0;
            return;
          }
          openImageViewer(img.dataset.original || img.src);
        });
        img.addEventListener('load', finalizeImageLayout);
        img.addEventListener('error', () => clearPendingMediaBottomScroll(row), { once: true });
        if (img.complete) finalizeImageLayout();
      }
    
      const expandBtn = row.querySelector('.msg-expand-btn');
      if (expandBtn && !msg.is_video_note) {
        expandBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const video = row.querySelector('.msg-video video');
          const src = video?.querySelector('source')?.getAttribute('src') || '';
          if (src) openMediaViewer(src, 'video');
        });
      }
    
      // Audio/video duration
      const audio = row.querySelector('audio');
      if (audio) {
        if (!msg.is_voice_note) {
          bindMediaPlaybackState(audio, msg, 'attachment-audio');
        }
        audio.addEventListener('loadedmetadata', () => {
          const audioWrap = audio.parentElement;
          if (!audioWrap) return;
          const dur = attachmentRenderer.formatDuration(audio.duration);
          const durEl = document.createElement('span');
          durEl.className = 'media-duration';
          durEl.textContent = dur;
          audioWrap.querySelector('div:last-child')?.prepend(durEl);
        });
      }
      const video = row.querySelector('video');
      if (video && !msg.is_video_note) {
        bindMediaPlaybackState(video, msg, 'attachment-video');
        const initialPosterUrl = attachmentHelpers.getAttachmentPosterUrl(msg);
        if (initialPosterUrl) {
          attachmentRenderer.applyPosterToVideoElement(video, initialPosterUrl);
        } else {
          attachmentRenderer.ensureAttachmentPoster(msg, { videoEl: video }).catch(() => {});
        }
        let videoLayoutHandled = false;
        let videoLayoutRetryFrame = 0;
        const markWideVideo = () => {
          if (!video.videoWidth || !video.videoHeight) return;
          row.classList.toggle('wide-media-message', video.videoWidth >= video.videoHeight);
        };
        const finalizeVideoLayout = () => {
          if (!row.isConnected) {
            if (videoLayoutRetryFrame) return;
            videoLayoutRetryFrame = requestAnimationFrame(() => {
              videoLayoutRetryFrame = 0;
              if (row.isConnected) finalizeVideoLayout();
            });
            return;
          }
          if (videoLayoutHandled) return;
          videoLayoutHandled = true;
          if (!isCurrentMessageRow(row)) {
            clearPendingMediaBottomScroll(row);
            return;
          }
          const rowChatId = Number(row.__messageData?.chat_id || row.__messageData?.chatId || getCurrentChatId() || 0);
          const shouldAutoScroll = Boolean(row.__autoScrollMediaToBottomOnLoad);
          const anchor = !shouldAutoScroll && !isNearBottom(8) ? captureScrollAnchor() : null;
          markWideVideo();
          if (anchor) requestAnimationFrame(() => restoreScrollAnchor(anchor, 1));
          const videoWrap = video.parentElement;
          if (!videoWrap) {
            clearPendingMediaBottomScroll(row);
            return;
          }
          const dur = attachmentRenderer.formatDuration(video.duration);
          const durEl = document.createElement('span');
          durEl.className = 'media-duration';
          durEl.textContent = dur;
          videoWrap.querySelector('div:last-child')?.prepend(durEl);
          clearPendingMediaBottomScroll(row);
          if (shouldAutoScroll) settleDeferredMediaBottomScroll(rowChatId);
          else scheduleMediaBottomScrollAnchorSave(rowChatId);
        };
        video.addEventListener('loadedmetadata', finalizeVideoLayout);
        if (video.readyState >= 1) finalizeVideoLayout();
      }
    
      window.BananzaVideoNoteHooks?.decorateMessageRow?.(row, msg);
      window.BananzaVoiceHooks?.decorateMessageRow?.(row, msg);
      // Ensure status UI is in sync (adds retry button when failed)
      updateRowStatus(row);
    
      return row;
    }
    
    
    
    function updateRowStatus(row) {
      try {
        const d = row.__messageData || {};
        let transfer = row.querySelector('.msg-transfer-status');
        if (d.client_status && d.client_upload?.total && !(d.is_voice_note && !d.is_video_note)) {
          if (!transfer) {
            transfer = document.createElement('div');
            transfer.className = 'msg-transfer-status';
            transfer.setAttribute('role', 'status');
            transfer.innerHTML = '<span class="msg-transfer-spinner" aria-hidden="true"></span><span class="msg-transfer-label"></span><progress class="msg-transfer-progress"></progress>';
            row.querySelector('.msg-bubble')?.prepend(transfer);
          }
          const { completed, total } = d.client_upload;
          const failed = d.client_status === 'failed';
          const uploading = d.client_status === 'sending' && completed < total;
          const label = failed ? t('Attachment upload failed')
            : uploading ? t('Uploading file {current} of {total}', { current: completed + 1, total })
            : d.client_status === 'queued' ? t('Preparing to send...') : t('Sending message...');
          transfer.querySelector('.msg-transfer-label').textContent = label;
          transfer.querySelector('.msg-transfer-spinner').hidden = failed;
          const progress = transfer.querySelector('progress');
          progress.hidden = failed;
          progress.max = total;
          progress.setAttribute('aria-label', label);
          if (uploading) progress.value = completed;
          else progress.removeAttribute('value');
          transfer.classList.toggle('is-failed', failed);
        } else if (transfer) transfer.remove();
        const statusEl = row.querySelector('.msg-status');
        if (!statusEl) return;
        if (d.client_status) {
          row.dataset.clientStatus = d.client_status;
          let retryBtn = row.querySelector('.msg-retry-btn');
          if (!retryBtn) {
            retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'msg-retry-btn';
            retryBtn.title = 'Retry';
            retryBtn.setAttribute('aria-label', 'Retry sending message');
            retryBtn.textContent = '\u21bb';
            const bubble = row.querySelector('.msg-bubble');
            if (bubble) bubble.appendChild(retryBtn);
            else row.appendChild(retryBtn);
            retryBtn.addEventListener('mousedown', (e) => e.preventDefault());
            retryBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              actions.retrySend(row);
            });
          }
          const statusValue = String(d.client_status || '').toLowerCase();
          const isSending = statusValue !== 'failed' || messageState.isOutboxSending(d.client_id || row.dataset.clientId || row.dataset.msgId);
          statusEl.className = `msg-status ${isSending ? 'sending' : 'failed'}`;
          statusEl.textContent = isSending ? '\u23f3' : '!';
          retryBtn.disabled = isSending;
          retryBtn.title = t(d.client_error || 'Retry');
          statusEl.title = t(d.client_error || '');
          row.classList.toggle('client-failed', !isSending);
          row.classList.toggle('client-sending', isSending);
          actions.scheduleRetryLayout();
          return;
        }
        statusEl.className = `msg-status${d.is_read ? ' read' : ''}`;
        statusEl.textContent = d.is_read ? '\u2713\u2713' : '\u2713';
        row.classList.remove('client-failed', 'client-sending');
        delete row.dataset.clientStatus;
        const retryBtn = row.querySelector('.msg-retry-btn');
        const retrySlot = retryBtn?.closest('.msg-retry-slot');
        if (retryBtn) retryBtn.remove();
        if (retrySlot && retrySlot.childElementCount === 0) retrySlot.remove();
      } catch (e) {}
    }
    
    
    
    function cleanupDuplicateDateSeparators() {
      const seenDates = new Set();
      messagesEl.querySelectorAll('.date-separator').forEach(sep => {
        const text = sep.textContent.trim();
        if (seenDates.has(text)) sep.remove();
        else seenDates.add(text);
      });
    }
    
    
    
    function refreshDateSeparators() {
      if (!messagesEl) return;
      messagesEl.querySelectorAll('.date-separator').forEach((sep) => {
        const createdAt = sep.dataset.dateIso || '';
        const target = sep.querySelector('span') || sep;
        if (createdAt) target.textContent = formatDate(createdAt);
        else target.textContent = tx(target.textContent);
      });
      getRenderedMessageRows().forEach((row) => {
        const createdAt = row.__messageData?.created_at || '';
        if (createdAt) row.dataset.date = formatDate(createdAt);
      });
      cleanupDuplicateDateSeparators();
      refreshScrollDateIndicator();
    }
    
    

    return {
      clearRenderedMessages,
      getRenderedMessageIdList,
      renderedMessageIdsMatch,
      resetReusableMessageRow,
      pinEventIdKey,
      rememberPinEvent,
      isPinEventDisplayed,
      systemEventIdKey,
      rememberSystemEvent,
      isSystemEventDisplayed,
      timelineTimestamp,
      buildTimelineItems,
      buildMessagesFragment,
      replaceRenderedMessages,
      primeAppendedMessageSideEffects,
      appendTimelineItems,
      appendPinEventIfVisible,
      appendSystemEventIfVisible,
      isCurrentMessageRow,
      messageHasDeferredMediaLayout,
      clearPendingMediaBottomScroll,
      noteMessageScrollUserIntent,
      scheduleMediaBottomScrollAnchorSave,
      settleDeferredMediaBottomScroll,
      markPendingMediaBottomScroll,
      markPendingMediaBottomScrollForMessages,
      cancelPendingMediaBottomScrollIfNeeded,
      createMessageGroup,
      renderMessages,
      appendMessage,
      createMessageEl,
      replaceRenderedMessage,
      withStableOutboxMedia,
      updateRowStatus,
      cleanupDuplicateDateSeparators,
      refreshDateSeparators,
      filterNewPinEvents,
      filterNewSystemEvents,
      renderPinSystemEvent,
      renderChatSystemEvent,
    };
  }

  messagesRoot.render = {
    createMessageRenderer,
  };
})();
