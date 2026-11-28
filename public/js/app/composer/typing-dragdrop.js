(function () {
  'use strict';

  const root = window.BananzaApp = window.BananzaApp || {};
  const composerRoot = root.composer = root.composer || {};

  function objectOrDefault(value) {
    return value && typeof value === 'object' ? value : {};
  }

  function createTypingDragDropController(options = {}) {
    const opts = objectOrDefault(options);
    const dom = objectOrDefault(opts.dom);
    const state = objectOrDefault(opts.state);
    const actions = objectOrDefault(opts.actions);
    const files = objectOrDefault(opts.files);
    const getCurrentChatId = typeof opts.getCurrentChatId === 'function'
      ? opts.getCurrentChatId
      : (typeof actions.getCurrentChatId === 'function' ? actions.getCurrentChatId : () => null);
    let dragCounter = 0;

    function sendTyping() {
      const chatId = getCurrentChatId();
      if (!chatId) return;
      (actions.sendWs || (() => false))({ type: 'typing', chatId });
    }

    function translate(key, params) {
      if (typeof opts.t === 'function') return opts.t(key, params);
      return String(key).replace(/\{(\w+)\}/g, (match, name) => (params && name in params ? params[name] : match));
    }

    function getActivityEntries() {
      const chatId = getCurrentChatId();
      const activity = typeof opts.getActivity === 'function' ? opts.getActivity() : opts.activity;
      if (!chatId || typeof activity?.getEntries !== 'function') return [];
      return activity.getEntries(chatId) || [];
    }

    function renderTypingBar() {
      const typingBar = dom.typingBar;
      if (!typingBar) return;
      const entries = getActivityEntries();
      if (entries.length === 0) {
        typingBar.classList.add('hidden');
        typingBar.replaceChildren();
        return;
      }

      const label = typingBar.ownerDocument.createElement('span');
      label.className = 'typing-bar-label';
      const names = entries.map((entry) => entry.username || translate('Someone'));
      label.textContent = entries.some((entry) => entry.activity === 'chatshot_generating')
        ? translate('chatShot is generating')
        : translate(names.length === 1 ? '{names} is typing' : '{names} are typing', { names: names.join(', ') });

      const dots = typingBar.ownerDocument.createElement('span');
      dots.className = 'typing-bar-dots';
      dots.setAttribute('aria-hidden', 'true');

      for (let index = 0; index < 3; index += 1) {
        const dot = typingBar.ownerDocument.createElement('span');
        dot.className = 'typing-bar-dot';
        dot.textContent = '.';
        dots.appendChild(dot);
      }

      typingBar.classList.remove('hidden');
      typingBar.replaceChildren(label, dots);
    }

    // Typing state lives per chat in the chat-list activity controller;
    // these stay as compatibility shims that just re-render for the current chat.
    function showTyping() {
      renderTypingBar();
    }

    function hideTyping() {
      renderTypingBar();
    }

    function handleDragEnter(event) {
      event.preventDefault();
      dragCounter += 1;
      if (getCurrentChatId()) dom.dragOverlay?.classList.remove('hidden');
    }

    function handleDragOver(event) {
      event.preventDefault();
    }

    function handleDragLeave(event) {
      event.preventDefault();
      dragCounter -= 1;
      if (dragCounter <= 0) {
        dom.dragOverlay?.classList.add('hidden');
        dragCounter = 0;
      }
    }

    function handleDrop(event) {
      event.preventDefault();
      dragCounter = 0;
      dom.dragOverlay?.classList.add('hidden');
      if (!getCurrentChatId()) return;
      const droppedFiles = event.dataTransfer?.files;
      if (droppedFiles?.length > 0) (files.uploadFiles || actions.uploadFiles)?.(droppedFiles);
    }

    function bindDragDropEvents(target = dom.chatArea || dom.chatView || document) {
      if (!target || target.__composerDragDropBound) return;
      target.__composerDragDropBound = true;
      target.addEventListener('dragenter', handleDragEnter);
      target.addEventListener('dragover', handleDragOver);
      target.addEventListener('dragleave', handleDragLeave);
      target.addEventListener('drop', handleDrop);
    }

    return {
      sendTyping,
      renderTypingBar,
      showTyping,
      hideTyping,
      handleDragEnter,
      handleDragOver,
      handleDragLeave,
      handleDrop,
      bindDragDropEvents,
    };
  }

  composerRoot.typingDragDrop = {
    createTypingDragDropController,
  };
})();
