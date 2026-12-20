(function () {
  'use strict';

  const root = window.BananzaApp = window.BananzaApp || {};
  const messagesRoot = root.messages = root.messages || {};

  function objectOrDefault(value) {
    return value && typeof value === 'object' ? value : {};
  }

  function createMessageUpdates(options = {}) {
    const opts = objectOrDefault(options);
    const win = opts.window || window;
    const doc = opts.document || document;
    const dom = objectOrDefault(opts.dom);
    const state = objectOrDefault(opts.state);
    const actions = objectOrDefault(opts.actions);
    const renderer = objectOrDefault(opts.renderer);
    const api = typeof opts.api === 'function' ? opts.api : (() => Promise.resolve({}));
    const esc = typeof opts.esc === 'function' ? opts.esc : (value) => String(value ?? '');
    const messagesEl = dom.messagesEl || doc.getElementById('messages');
    const messageCache = opts.messageCache || window.messageCache || null;

    function getCurrentChatId() {
      return Number(state.getCurrentChatId?.() || 0) || null;
    }

    const t = typeof opts.t === 'function' ? opts.t : value => value;
    const selected = new Set();
    let selectionChatId = null, hidingBusy = false;
    const selectionPanel = doc.getElementById('messageSelectionPanel');

    function renderSelection(rows = null) {
      if (selectionChatId !== getCurrentChatId()) { selected.clear(); selectionChatId=getCurrentChatId(); }
      if(selectionPanel && selectionPanel.classList.contains('hidden')!==!selected.size)selectionPanel.classList.toggle('hidden',!selected.size);
      const count=doc.getElementById('messageSelectionCount');
      const label=t('Selected messages: {count}').replace('{count}',selected.size);
      if(count && count.textContent!==label)count.textContent=label;
      (Array.isArray(rows) ? rows : messagesEl?.querySelectorAll('[data-msg-id]'))?.forEach(row=>{
        const checked=selected.has(Number(row.dataset.msgId));
        if(row.classList.contains('message-selected')!==checked)row.classList.toggle('message-selected',checked);
        const button=row.querySelector('.msg-select-btn');
        if(button && button.getAttribute('aria-pressed')!==String(checked))button.setAttribute('aria-pressed',String(checked));
      });
      const button=doc.getElementById('hideSelectedMessages');if(button)button.disabled=hidingBusy;
    }
    function toggleMessageSelection(id) {
      if(hidingBusy)return;
      if(selectionChatId!==getCurrentChatId())selected.clear();
      selectionChatId=getCurrentChatId();id=Number(id);
      if(selected.has(id))selected.delete(id);else selected.add(id);
      renderSelection();
    }
    function removeHiddenSurfaces(ids) {
      const set=new Set(ids.map(Number));
      const anchor=actions.captureScrollAnchor?.();
      messagesEl?.querySelectorAll('[data-msg-id]').forEach(row=>{
        const id=Number(row.dataset.msgId), message=row.__messageData;
        if(set.has(id)) {
          actions.hideDeletedMessageSurfaces?.(id);
          row.querySelectorAll('audio,video').forEach(media=>{try{media.pause();media.removeAttribute('src');media.load?.();}catch{}});
          row.remove(); actions.forgetDisplayedMessage?.(id); selected.delete(id);
          if(Number(state.getEditMessageId?.())===id)actions.clearEdit?.({clearInput:true});
        } else if(message && (set.has(Number(message.reply_to_id || message.reply_msg_id)) || set.has(Number(message.forwarded_from_message_id)) || set.has(Number(message.saved_from_message_id)))) {
          const clean=messageCache.sanitizeMessage(message);
          if(clean)renderer.replaceRenderedMessage?.(clean);
        }
      });
      messagesEl?.querySelectorAll('[data-pin-message-id]').forEach(row=>{if(set.has(Number(row.dataset.pinMessageId)))row.remove();});
      doc.querySelectorAll('#searchResults [data-message-id],#searchResults [data-msg-id]').forEach(row=>{if(set.has(Number(row.dataset.messageId||row.dataset.msgId)))row.remove();});
      actions.clearHiddenReferences?.(set);
      actions.cleanupEmptyMessageGroups?.(); actions.refreshDateSeparators?.();
      if(anchor?.messageId && !set.has(Number(anchor.messageId)))actions.restoreScrollAnchor?.(anchor,1);
      for(const id of ids) {
        const saved=actions.getScrollAnchor?.(getCurrentChatId());
        if(Number(saved?.messageId)===Number(id))actions.deleteScrollAnchor?.(getCurrentChatId());
      }
      renderSelection();
    }
    async function applyHiddenMessages(payload) {
      const rows=(payload.messageIds||[]).map(id=>({message_id:Number(id),chat_id:Number(payload.chatId)}));
      if(messageCache?.applyHiddenMessages)await messageCache.applyHiddenMessages(rows);
      else removeHiddenSurfaces(payload.messageIds||[]);
    }
    async function hideMessages(ids) {
      if(hidingBusy)return false;
      if(win.navigator?.onLine===false) { await win.BananzaDialogs.alert('Connect to the internet to delete messages for you.');return false; }
      const chatId=getCurrentChatId(),messageIds=[...new Set(ids.map(Number))];
      if(!chatId||!messageIds.length)return false;
      if(!(await win.BananzaDialogs.confirm('Delete these messages only for you? Other participants will keep them.')))return false;
      hidingBusy=true;renderSelection();
      try {
        const result=await api(`/api/chats/${chatId}/messages/hide`,{method:'POST',body:{messageIds}});
        await applyHiddenMessages(result); await actions.loadChats?.();return true;
      } catch(error) {
        await win.BananzaDialogs.alert('Could not delete messages for you. Try again.');return false;
      } finally {hidingBusy=false;renderSelection();}
    }
    const syncHiddenMessages=()=>messageCache?.syncHiddenMessages?.(api);
    win.addEventListener('bananza:messages-hidden',event=>removeHiddenSurfaces(event.detail?.messageIds||[]));
    doc.getElementById('hideSelectedMessages')?.addEventListener('click',()=>hideMessages([...selected]));
    doc.getElementById('cancelMessageSelection')?.addEventListener('click',()=>{selected.clear();renderSelection();});
    if (messagesEl && win.MutationObserver) {
      new win.MutationObserver(records => {
        const rows = new Set();
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1 || !node.isConnected || node.matches('.ui-glyph,.ui-icon-legacy')) continue;
            if (node.matches('[data-msg-id]')) rows.add(node);
            if (node.matches('.msg-select-btn')) rows.add(node.closest('[data-msg-id]'));
            node.querySelectorAll('[data-msg-id]').forEach(row => rows.add(row));
          }
        }
        rows.delete(null);
        if (rows.size || selectionChatId !== getCurrentChatId()) renderSelection([...rows]);
      }).observe(messagesEl, { childList: true, subtree: true });
    }

    async function deleteMessage(id) {
      if (!(await win.BananzaDialogs.confirm('Delete this message for everyone?'))) return;
      try {
        await api(`/api/messages/${id}`, { method: 'DELETE' });
        markMessageDeleted(id);
        actions.loadChats?.();
      } catch (err) {
        console.error('[delete] failed:', err);
      }
    }

    function markMessageDeleted(msgId, chatId = getCurrentChatId()) {
      try { messageCache?.deleteMessage?.(chatId, msgId).catch(() => {}); } catch (e) {}
      actions.ensureScrollAnchorsLoaded?.();
      const activeChatId = Number(getCurrentChatId() || 0);
      const targetChatId = Number(chatId || activeChatId || 0);
      const savedAnchor = targetChatId ? actions.getScrollAnchor?.(targetChatId) : null;
      const deletedAnchorWasSaved = Boolean(savedAnchor?.messageId && Number(savedAnchor.messageId) === Number(msgId));
      const isActiveChat = targetChatId > 0 && targetChatId === activeChatId;
      const preserveAnchor = isActiveChat ? actions.captureScrollAnchor?.() : null;
      const el = messagesEl?.querySelector?.(`[data-msg-id="${msgId}"]`);
      if (!el) {
        updateVisibleReplyQuotesFromMessage({ id: msgId, chat_id: targetChatId, is_deleted: true, text: 'Message deleted' });
        if (deletedAnchorWasSaved && targetChatId) actions.deleteScrollAnchor?.(targetChatId);
        console.warn('[markDeleted] element not found for', msgId);
        return;
      }
      actions.hideDeletedMessageSurfaces?.(msgId);
      if (Number(state.getEditMessageId?.() || 0) === Number(msgId)) actions.clearEdit?.({ clearInput: true });
      el.querySelectorAll('audio, video').forEach((media) => {
        try {
          media.pause?.();
          media.currentTime = 0;
        } catch (e) {}
      });

      const previousMessage = el.__messageData ? { ...el.__messageData } : null;
      const deletedPreviewText = 'Message deleted';
      const deletedMessage = {
        ...(previousMessage || {}),
        id: Number(previousMessage?.id || msgId || 0),
        chat_id: Number(previousMessage?.chat_id || previousMessage?.chatId || targetChatId || activeChatId || 0),
        user_id: Number(previousMessage?.user_id || el.dataset.userId || 0),
        is_deleted: true,
        text: deletedPreviewText,
        file_id: null,
        file_name: null,
        file_stored: null,
        file_type: null,
        file_mime: null,
        file_size: null,
        client_file_url: '',
        client_poster_url: '',
        file_poster_available: false,
        previews: [],
        reactions: [],
        edited_at: null,
        poll: null,
        is_voice_note: false,
        is_video_note: false,
        voice_duration_ms: null,
        media_note_duration_ms: null,
        transcription_status: 'idle',
        transcription_text: '',
        transcription_provider: '',
        transcription_model: '',
        transcription_error: '',
        client_status: null,
      };

      let replaced = false;
      try {
        replaced = renderer.replaceRenderedMessage?.(deletedMessage);
      } catch (e) {
        console.warn('[markDeleted] rerender failed for', msgId, e);
      }

      if (!replaced) {
        const bubble = el.querySelector('.msg-bubble');
        if (!bubble) {
          console.warn('[markDeleted] bubble not found');
          return;
        }
        const timeEl = bubble.querySelector('.msg-time');
        const timeText = timeEl ? timeEl.textContent : '';
        bubble.innerHTML = `<span class="msg-deleted">Message deleted</span><span class="msg-time">${esc(timeText)}</span>`;
        el.classList.remove('video-note-row', 'video-note-playing', 'media-message', 'poll-message', 'emoji-only-message', 'client-failed', 'client-sending');
        delete el.dataset.clientStatus;
        el.__messageData = deletedMessage;
        el.__voiceMessage = null;
        if (el.__replyPayload) {
          el.__replyPayload = {
            ...el.__replyPayload,
            text: deletedPreviewText,
            is_voice_note: false,
            is_video_note: false,
          };
        }
        el.querySelector('.msg-reply-btn')?.remove();
        el.querySelector('.msg-react-btn')?.remove();
        el.querySelector('.msg-edit-btn')?.remove();
        el.querySelector('.msg-context-convert-btn')?.remove();
        el.querySelector('.msg-restore-original-btn')?.remove();
        el.querySelector('.msg-save-note-btn')?.remove();
        el.querySelector('.msg-forward-btn')?.remove();
        el.querySelector('.msg-actions')?.remove();
      } else {
        const replacement = messagesEl.querySelector(`[data-msg-id="${msgId}"]`);
        if (replacement?.__replyPayload) {
          replacement.__replyPayload = {
            ...replacement.__replyPayload,
            text: deletedPreviewText,
            is_voice_note: false,
            is_video_note: false,
          };
        }
      }

      updateVisibleReplyQuotesFromMessage(deletedMessage);
      win.requestAnimationFrame(() => {
        if (isActiveChat && preserveAnchor?.messageId) actions.restoreScrollAnchor?.(preserveAnchor, 1);
        if (targetChatId) actions.saveCurrentScrollAnchor?.(targetChatId, { force: true });
      });
    }

    function updateVisibleReplyQuotesFromMessage(msg) {
      if (!msg?.id) return;
      const text = actions.getReplyPreviewText?.(msg) || '';
      actions.updateReplyBarFromMessage?.(msg, text);
      messagesEl?.querySelectorAll?.(`.msg-reply[data-reply-id="${msg.id}"] .msg-reply-text`).forEach((el) => {
        el.textContent = text;
        const quote = el.closest('.msg-reply');
        const files = root.attachments?.getMessageAttachments(msg) || [];
        quote.querySelector('.quote-attachments')?.remove();
        quote.insertAdjacentHTML('afterbegin', root.attachments?.renderAttachmentThumbnails(files, msg) || '');
        const row = quote.closest('.msg-row');
        if (row?.__messageData) {
          row.__messageData.reply_attachments = files;
          row.__messageData.reply_text = text;
          try { messageCache?.upsertMessage?.(row.__messageData).catch(() => {}); } catch (error) {}
        }
      });
    }

    function applyMessageUpdate(msg, options = {}) {
      if (!msg?.id || messageCache?.isHidden?.(msg.id)) return;
      msg = messageCache?.sanitizeMessage?.(msg) || msg;
      updateVisibleReplyQuotesFromMessage(msg);
      actions.applyOwnReadStateToMessage?.(msg, msg.chat_id || getCurrentChatId());
      try { messageCache?.upsertMessage?.(msg).catch(() => {}); } catch (e) {}
      if (Number(msg.chat_id || 0) !== Number(getCurrentChatId() || 0)) return;
      renderer.replaceRenderedMessage?.(msg, options);
      actions.refreshReactionPickerForMessage?.(msg);
    }

    return {
      hideMessages, toggleMessageSelection, applyHiddenMessages, syncHiddenMessages,
      deleteMessage,
      markMessageDeleted,
      updateVisibleReplyQuotesFromMessage,
      applyMessageUpdate,
    };
  }

  messagesRoot.updates = {
    createMessageUpdates,
  };
})();
