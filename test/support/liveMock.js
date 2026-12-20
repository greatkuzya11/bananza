const { EventEmitter } = require('node:events');
module.exports = class LiveSocket extends EventEmitter {
  constructor(url) {
    super();
    if (!url.endsWith('/mock-live/attach')) throw Error('wrong sideband');
    this.readyState = 1;
    setImmediate(() => {
      this.emit('open');
      const input = {
        type: 'session.input_transcript.delta',
        event_id: 'one',
        start_ms: 0,
        end_ms: 1200,
        delta: 'Hello',
      };
      this.event(input);
      this.event(input);
      this.event({
        type: 'session.output_transcript.delta',
        event_id: 'two',
        start_ms: 500,
        end_ms: 1500,
        delta: 'Hi',
      });
      this.event({
        type: 'session.input_transcript.delta',
        event_id: 'three',
        start_ms: 1250,
        end_ms: 2400,
        delta: ' world',
      });
      this.event({ type: 'session.usage.updated', usage: { seconds: 4 } });
      this.event({
        type: 'response.event',
        delegation_id: 'job',
        event: {
          type: 'response.output_text.annotation.added',
          annotation: { type: 'url_citation', url: 'https://example.com/doc', title: 'Product details' },
        },
      });
      this.event({
        type: 'response.event',
        delegation_id: 'job',
        event: {
          type: 'response.output_item.done',
          item: {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: 'Not for display\n📌 Price 125 €\n📌 Price 125 €',
                annotations: [
                  { type: 'url_citation', url: 'https://example.com/doc' },
                  { type: 'url_citation', url: 'javascript:alert(1)' },
                  {
                    type: 'container_file_citation',
                    container_id: 'cntr_mock',
                    file_id: 'cfile_mock',
                    filename: 'report.txt',
                  },
                ],
              },
            ],
          },
        },
      });
      const item = {
        type: 'function_call',
        name: 'send_message',
        call_id: 'abc',
        arguments: '{"text":"Approved message"}',
      };
      this.event({
        type: 'response.event',
        delegation_id: 'job',
        event: { type: 'response.output_item.done', item },
      });
      this.event({
        type: 'response.event',
        delegation_id: 'job',
        event: { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 30 } } },
      });
    });
  }
  event(event) {
    this.emit('message', JSON.stringify(event));
  }
  send(raw) {
    const e = JSON.parse(raw);
    if (e.type === 'response.item.create') this.item = e.item;
    if (e.type === 'response.create' && this.item?.call_id === 'abc') {
      this.event({
        type: 'response.event',
        delegation_id: 'followup',
        event: {
          type: 'response.output_item.done',
          item: {
            type: 'message',
            role: 'assistant',
            content: [{
              type: 'output_text',
              text: '📌 [Store](https://example.com/store)\n📌 https://example.com/doc',
            }],
          },
        },
      });
      this.event({ type: 'session.output_transcript.delta', start_ms: 3700, end_ms: 4300, delta: 'Done' });
    }
    if (e.type === 'session.close')
      setImmediate(() => this.event({ type: 'session.closed', usage: { seconds: 9 } }));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
};
