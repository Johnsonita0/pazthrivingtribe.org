import { useEffect, useRef, useState } from 'react';
import './CustomerSupportChat.css';

const welcomeMessage = {
  role: 'assistant',
  content: 'Hi, I’m Mentor Charles. I can help you find your next step, reflect on a goal, or learn more about PAZ. What would you like help with?'
};

const chatTips = [
  'Hi, I’m Mentor Charles! Tap me whenever you need help.',
  'Need help setting a goal? Ask Mentor Charles.',
  'Want to talk to a person? Open the Team tab.',
  'Prefer WhatsApp? You can reach PAZ from here.'
];

const whatsappUrl = 'https://wa.me/2348037383820';

export default function CustomerSupportChat({ planner = false, pazWorld = false }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('mentor');
  const [messages, setMessages] = useState([welcomeMessage]);
  const [draft, setDraft] = useState('');
  const [form, setForm] = useState({ name: '', email: '', message: '' });
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [tipIndex, setTipIndex] = useState(chatTips.length - 1);
  const [tipVisible, setTipVisible] = useState(false);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, open, view]);

  useEffect(() => {
    if (open) return undefined;

    let showTimer;
    let hideTimer;

    const scheduleTip = () => {
      showTimer = window.setTimeout(() => {
        setTipIndex((current) => (current + 1) % chatTips.length);
        setTipVisible(true);
        hideTimer = window.setTimeout(() => {
          setTipVisible(false);
          scheduleTip();
        }, 5000);
      }, 12000);
    };

    scheduleTip();
    return () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(hideTimer);
    };
  }, [open]);

  const sendMessage = async (event) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || sending) return;

    const history = messages
      .filter((item) => item.role === 'user' || item.role === 'assistant')
      .slice(-8)
      .map((item) => ({ role: item.role, content: item.content }));
    setMessages((current) => [...current, { role: 'user', content: message }]);
    setDraft('');
    setNotice('');
    setSending(true);

    try {
      const response = await fetch('/api/mentor-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          history,
          pageContext: window.location.pathname
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Mentor Charles could not reply. Please try again.');
      if (typeof payload.message !== 'string' || !payload.message.trim()) {
        throw new Error('Mentor Charles could not create a reply. Please try again.');
      }
      setMessages((current) => [...current, { role: 'assistant', content: payload.message.trim() }]);
    } catch (error) {
      setNotice(error.message || 'Mentor Charles could not reply. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const contactSupport = async (event) => {
    event.preventDefault();
    setSending(true);
    setNotice('');
    try {
      const response = await fetch('/api/customer-support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Unable to send your message.');
      setForm({ name: '', email: '', message: '' });
      setNotice('Message sent. Our support team has been notified by email.');
    } catch (error) {
      setNotice(error.message || 'Unable to send your message.');
    } finally {
      setSending(false);
    }
  };

  const changeView = (nextView) => {
    setView(nextView);
    setNotice('');
  };

  const toggleChat = () => {
    if (!open) setTipVisible(false);
    setOpen((current) => !current);
  };

  return (
    <div className={`mentor-chat-widget${planner ? ' is-planner' : ''}${pazWorld ? ' is-paz-world' : ''}`}>
      {open && (
        <section className="mentor-chat-panel" aria-labelledby="mentor-chat-title">
          <header className="mentor-chat-header">
            <img className="mentor-chat-avatar" src="/mentor-charles-robot.png" alt="" />
            <div className="mentor-chat-heading">
              <h2 id="mentor-chat-title">Mentor Charles</h2>
              <p><span className="mentor-chat-online-dot" aria-hidden="true" /> Here to help</p>
            </div>
            <button className="mentor-chat-close" type="button" onClick={toggleChat} aria-label="Close Mentor Charles chat">×</button>
          </header>

          <div className="mentor-chat-tabs" role="group" aria-label="Choose help type">
            <button type="button" aria-pressed={view === 'mentor'} className={view === 'mentor' ? 'is-active' : ''} onClick={() => changeView('mentor')}>Mentor Charles</button>
            <button type="button" aria-pressed={view === 'team'} className={view === 'team' ? 'is-active' : ''} onClick={() => changeView('team')}>Team</button>
            <button type="button" aria-pressed={view === 'whatsapp'} className={view === 'whatsapp' ? 'is-active' : ''} onClick={() => changeView('whatsapp')}>WhatsApp</button>
          </div>

          <div className="mentor-chat-tab-panel">
            {view === 'mentor' ? (
              <>
                <div className="mentor-chat-messages" role="log" aria-label="Conversation with Mentor Charles" aria-live="polite">
                  {messages.map((item, index) => (
                    <p className={`mentor-chat-message ${item.role === 'user' ? 'from-user' : 'from-assistant'}`} key={`${item.role}-${index}`}>{item.content}</p>
                  ))}
                  {sending && <p className="mentor-chat-typing" role="status">Mentor Charles is thinking…</p>}
                  <div ref={messagesEndRef} />
                </div>
                <form className="mentor-chat-compose" onSubmit={sendMessage}>
                  <label className="mentor-chat-sr-only" htmlFor="mentor-chat-input">Your message</label>
                  <textarea id="mentor-chat-input" rows="2" maxLength={2000} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ask a question or share a goal…" disabled={sending} />
                  <button type="submit" disabled={sending || !draft.trim()} aria-label="Send message">{sending ? '…' : 'Send'}</button>
                </form>
                <p className="mentor-chat-disclaimer">AI support, not professional or emergency care. If someone is in immediate danger, contact local emergency services or a trusted professional.</p>
              </>
            ) : view === 'team' ? (
              <form className="mentor-support-form" onSubmit={contactSupport}>
                <p>Send a question or concern to the PAZ team. We’ll follow up by email.</p>
                <label>Your name<input required maxLength={120} autoComplete="name" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></label>
                <label>Email address<input required type="email" maxLength={254} autoComplete="email" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} /></label>
                <label>Your message<textarea required rows="3" maxLength={4000} value={form.message} onChange={(event) => setForm((current) => ({ ...current, message: event.target.value }))} /></label>
                <button type="submit" disabled={sending}>{sending ? 'Sending…' : 'Send to PAZ support'}</button>
              </form>
            ) : (
              <div className="mentor-chat-whatsapp">
                <p>Prefer WhatsApp? Message the PAZ team directly.</p>
                <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                  <i className="fa-brands fa-whatsapp" aria-hidden="true" />
                  Chat with PAZ on WhatsApp
                </a>
              </div>
            )}
            {notice && <p className={`mentor-chat-notice ${notice.startsWith('Message sent') ? 'is-success' : ''}`} role="alert">{notice}</p>}
          </div>
        </section>
      )}

      {tipVisible && !open && (
        <p className="mentor-chat-tip" role="status">{chatTips[tipIndex]}</p>
      )}
      <button
        className="mentor-chat-launcher"
        type="button"
        onClick={toggleChat}
        aria-label={open ? 'Close Mentor Charles chat' : 'Open Mentor Charles helper'}
        aria-expanded={open}
        title="Chat with Mentor Charles"
      >
        <img src="/mentor-charles-robot.png" alt="" />
      </button>
    </div>
  );
}
