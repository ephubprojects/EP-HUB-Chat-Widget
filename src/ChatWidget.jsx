import { useState, useEffect, useRef } from 'react'
import {
  db, storage,
  doc, setDoc, getDoc, addDoc, collection, serverTimestamp, onSnapshot,
  sRef, uploadBytes, getDownloadURL,
} from './firebase'
import VoiceBubble from './VoiceBubble'

// ─── UI strings — ES (default) and EN ────────────────────────────────────────
const CHAT_STRINGS = {
  es: {
    online:      'Estamos en Línea',
    greeting:    '👋 ¡Hola! ¿Con quién deseas hablar hoy?',
    adminTitle:  'Chat con Admin',
    adminDesc:   'Habla directamente con la administración',
    ligaTitle:   'Soporte General',
    ligaDesc:    'Soporte general y preguntas frecuentes',
    namePrompt:  'Para personalizar esta conversación, ¿podrías compartirnos tu nombre?',
    namePH:      'Tu nombre…',
    nameListen:  'Escuchando…',
    starting:    '⏳ Iniciando...',
    continueTxt: 'Continuar →',
    msgPH:       'Escribe un mensaje…',
    recording:   'Grabando…',
    greet:       n => `Ok ${n}, ¿Cómo podemos ayudarte? 😊`,
  },
  en: {
    online:      'We\'re Online',
    greeting:    '👋 Hi! Who would you like to chat with today?',
    adminTitle:  'Chat with Admin',
    adminDesc:   'Talk directly with administration',
    ligaTitle:   'General Support',
    ligaDesc:    'General support and frequently asked questions',
    namePrompt:  'To personalize this chat, could you share your name?',
    namePH:      'Your name…',
    nameListen:  'Listening…',
    starting:    '⏳ Starting...',
    continueTxt: 'Continue →',
    msgPH:       'Type a message…',
    recording:   'Recording…',
    greet:       n => `Hi ${n}, how can we help you? 😊`,
  },
}

// ─── ChatWidget ───────────────────────────────────────────────────────────────
// Floating chat bubble shown on any public page.
// Props (all optional):
//   brandName   — name shown in header  (default: "Chat")
//   brandIcon   — emoji icon            (default: "💬")
//   primaryColor — CSS color            (default: "#10b981")
//   chatTypes   — array of { type, icon, title, desc } objects
export default function ChatWidget({
  brandName    = 'Chat',
  brandIcon    = '💬',
  primaryColor = '#10b981',
  chatTypes    = null,
}) {
  const [open,      setOpen]      = useState(false)
  const [step,      setStep]      = useState('select') // 'select'|'name'|'chat'
  const [chatType,  setChatType]  = useState(null)
  const [nameInput, setNameInput] = useState('')
  const [userName,  setUserName]  = useState('')
  const [messages,  setMessages]  = useState([])
  const [inputText, setInputText] = useState('')
  const [sessionId, setSessionId] = useState(null)
  const [sending,   setSending]   = useState(false)
  const endRef = useRef(null)

  const [recording,    setRecording]    = useState(false)
  const [recDuration,  setRecDuration]  = useState(0)
  const recorderRef = useRef(null)
  const chunksRef   = useRef([])
  const recTimerRef = useRef(null)

  const [lang,      setLang]      = useState('es')
  const t = CHAT_STRINGS[lang]
  const [listening, setListening] = useState(false)
  const recognizerRef = useRef(null)

  const darkerColor = primaryColor  // use primaryColor for gradient start
  const grad = `linear-gradient(135deg,${primaryColor},${primaryColor}cc)`

  // Default chat type options if none provided
  const typeOptions = chatTypes || [
    { type:'admin', icon:'👨‍💼', title:t.adminTitle, desc:t.adminDesc },
    { type:'support', icon:'💬', title:t.ligaTitle, desc:t.ligaDesc },
  ]

  useEffect(() => { endRef.current?.scrollIntoView({ behavior:'smooth' }) }, [messages])

  // Live listener — receives admin replies in real time
  useEffect(() => {
    if (!sessionId) return
    const unsub = onSnapshot(doc(db,'chatSessions',sessionId), snap => {
      if (snap.exists()) setMessages(snap.data().messages || [])
    }, () => {})
    return unsub
  }, [sessionId])

  function openChat()  { setOpen(true) }
  function closeChat() { setOpen(false) }
  function reset() {
    recognizerRef.current?.abort()
    setListening(false)
    setStep('select'); setChatType(null); setNameInput(''); setUserName('')
    setMessages([]); setInputText(''); setSessionId(null)
  }

  function startListening() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR || listening) return
    const recog = new SR()
    recog.lang = lang === 'es' ? 'es-MX' : 'en-US'
    recog.interimResults = false
    recog.maxAlternatives = 1
    recog.onstart  = () => setListening(true)
    recog.onresult = e  => setNameInput(e.results[0][0].transcript)
    recog.onerror  = () => setListening(false)
    recog.onend    = () => setListening(false)
    recog.start()
    recognizerRef.current = recog
  }

  async function selectType(type) { setChatType(type); setStep('name') }

  async function submitName() {
    const name = nameInput.trim()
    if (!name) return
    setSending(true)
    try {
      const greeting = t.greet(name)
      const initMsgs = [{ from:'system', text:greeting, ts:Date.now() }]
      const ref = await addDoc(collection(db,'chatSessions'), {
        type: chatType, userName: name, status:'open', read:false,
        createdAt: serverTimestamp(), lastActivity: serverTimestamp(), messages: initMsgs
      })
      setSessionId(ref.id)
      setUserName(name)
      setStep('chat')
    } catch(e) {}
    setSending(false)
  }

  async function sendMessage() {
    const text = inputText.trim()
    if (!text || !sessionId) return
    setInputText('')
    const newMsg = { from:'user', text, ts:Date.now() }
    setMessages(prev => [...prev, newMsg])
    try {
      const snap = await getDoc(doc(db,'chatSessions',sessionId))
      const cur  = snap.exists() ? (snap.data().messages || []) : messages
      await setDoc(doc(db,'chatSessions',sessionId), { messages:[...cur, newMsg], lastActivity:serverTimestamp(), read:false }, { merge:true })
    } catch(e) {}
  }

  async function startRecording() {
    if (!sessionId) return
    try {
      const stream   = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm'
                     : MediaRecorder.isTypeSupported('audio/mp4')  ? 'audio/mp4' : ''
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {})
      chunksRef.current = []
      recorder.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data) }
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop())
        const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' })
        uploadVoice(blob, mimeType || 'audio/webm')
      }
      recorder.start()
      recorderRef.current = recorder
      setRecording(true)
      setRecDuration(0)
      recTimerRef.current = setInterval(() => setRecDuration(d => d + 1), 1000)
    } catch(e) {}
  }

  function cancelRecording() {
    clearInterval(recTimerRef.current)
    setRecording(false)
    if (recorderRef.current) {
      recorderRef.current.onstop = null
      try { recorderRef.current.stream?.getTracks().forEach(t => t.stop()) } catch(e) {}
      try { recorderRef.current.stop() } catch(e) {}
    }
  }

  async function uploadVoice(blob, mimeType) {
    if (!sessionId) return
    setSending(true)
    try {
      const ext      = mimeType.includes('mp4') ? 'mp4' : 'webm'
      const path     = `chatVoice/${sessionId}/${Date.now()}.${ext}`
      const ref      = sRef(storage, path)
      await uploadBytes(ref, blob)
      const voiceUrl = await getDownloadURL(ref)
      const newMsg   = { from:'user', voice: voiceUrl, ts: Date.now() }
      setMessages(prev => [...prev, newMsg])
      const snap = await getDoc(doc(db,'chatSessions',sessionId))
      const cur  = snap.exists() ? (snap.data().messages || []) : messages
      await setDoc(doc(db,'chatSessions',sessionId), { messages:[...cur, newMsg], lastActivity:serverTimestamp(), read:false }, { merge:true })
    } catch(e) {}
    setSending(false)
    setRecording(false)
  }

  const panelH   = { background:'#fff', borderRadius:20, overflow:'hidden', boxShadow:'0 28px 90px rgba(0,0,0,.28)', animation:'chatFadeIn .3s cubic-bezier(.22,.68,0,1.3) both' }
  const inpStyle = { padding:'10px 14px', border:'1.5px solid rgba(16,185,129,.3)', borderRadius:99, fontSize:13, outline:'none', fontFamily:'inherit', color:'#0f172a', width:'100%', background:'#f8fffe' }

  return (
    <>
      {/* ── Floating trigger ── */}
      {!open && (
        <div style={{ position:'fixed', bottom:28, right:28, zIndex:8000, display:'flex', flexDirection:'column', alignItems:'center', gap:5, userSelect:'none' }}>
          <button onClick={openChat} title={`Chat con ${brandName}`} style={{
            width:66, height:66, borderRadius:'50%', border:'3px solid rgba(255,255,255,.85)',
            background:grad, cursor:'pointer', fontSize:32,
            display:'flex', alignItems:'center', justifyContent:'center',
            animation:'chatPulse 2.8s ease-in-out infinite', color:'#fff',
            boxShadow:'0 8px 32px rgba(16,185,129,.5)',
          }}>{brandIcon}</button>
          <div style={{ fontFamily:'Rajdhani,sans-serif', fontWeight:900, fontSize:12, color:'#0f172a', letterSpacing:'.12em', textShadow:'0 1px 4px rgba(255,255,255,.9)' }}>{brandName}</div>
          <div style={{ display:'flex', alignItems:'center', gap:5, background:`${primaryColor}e6`, borderRadius:99, padding:'4px 11px', boxShadow:`0 4px 16px ${primaryColor}66` }}>
            <span style={{ width:7, height:7, borderRadius:'50%', background:'#fff', display:'inline-block', animation:'chatBlink 1.6s ease-in-out infinite' }} />
            <span style={{ color:'#fff', fontSize:10, fontWeight:800, letterSpacing:'.08em' }}>{t.online}</span>
          </div>
        </div>
      )}

      {/* ── Chat panel ── */}
      {open && (
        <div style={{ position:'fixed', bottom:28, right:18, zIndex:8000, width:'min(354px,calc(100vw - 36px))', ...panelH }}>

          {/* Header */}
          <div style={{ background:grad, padding:'14px 18px', display:'flex', alignItems:'center', justifyContent:'space-between', position:'relative', overflow:'hidden' }}>
            <div style={{ position:'absolute', right:-18, top:-18, fontSize:80, opacity:.12, pointerEvents:'none', animation:'chatBallSpin 18s linear infinite' }}>{brandIcon}</div>
            <div style={{ display:'flex', alignItems:'center', gap:10, position:'relative' }}>
              <div style={{ width:42, height:42, borderRadius:'50%', background:'rgba(255,255,255,.25)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:22, boxShadow:'0 2px 10px rgba(0,0,0,.15)' }}>{brandIcon}</div>
              <div>
                <div style={{ fontFamily:'Rajdhani,sans-serif', fontWeight:900, color:'#fff', fontSize:18, letterSpacing:'.1em', lineHeight:1 }}>{brandName}</div>
                <div style={{ display:'flex', alignItems:'center', gap:5, marginTop:3 }}>
                  <span style={{ width:7, height:7, borderRadius:'50%', background:'#fff', display:'inline-block', animation:'chatBlink 1.6s ease-in-out infinite', boxShadow:'0 0 6px rgba(255,255,255,.8)' }} />
                  <span style={{ color:'rgba(255,255,255,.92)', fontSize:10, fontWeight:700, letterSpacing:'.08em' }}>{t.online}</span>
                </div>
              </div>
            </div>
            <div style={{ display:'flex', gap:6, position:'relative', alignItems:'center' }}>
              {/* Language toggle */}
              <div style={{ display:'flex', borderRadius:99, overflow:'hidden', border:'1.5px solid rgba(255,255,255,.35)', fontSize:10, fontWeight:800, letterSpacing:'.06em' }}>
                <button onClick={() => setLang('es')} style={{ padding:'3px 8px', border:'none', cursor:'pointer', background: lang==='es' ? 'rgba(255,255,255,.9)' : 'transparent', color: lang==='es' ? primaryColor : 'rgba(255,255,255,.8)', transition:'all .18s' }}>ES</button>
                <button onClick={() => setLang('en')} style={{ padding:'3px 8px', border:'none', cursor:'pointer', background: lang==='en' ? 'rgba(255,255,255,.9)' : 'transparent', color: lang==='en' ? primaryColor : 'rgba(255,255,255,.8)', transition:'all .18s' }}>EN</button>
              </div>
              {step !== 'select' && (
                <button onClick={reset} title="Nueva conversación" style={{ width:28, height:28, borderRadius:'50%', border:'none', background:'rgba(255,255,255,.2)', color:'#fff', cursor:'pointer', fontSize:13, display:'flex', alignItems:'center', justifyContent:'center' }}>↩</button>
              )}
              <button onClick={closeChat} style={{ width:28, height:28, borderRadius:'50%', border:'none', background:'rgba(255,255,255,.2)', color:'#fff', cursor:'pointer', fontSize:18, display:'flex', alignItems:'center', justifyContent:'center', lineHeight:1 }}>×</button>
            </div>
          </div>

          {/* ── Select type ── */}
          {step === 'select' && (
            <div style={{ padding:'22px 20px 24px' }}>
              <p style={{ color:'#475569', fontSize:13, lineHeight:1.65, marginBottom:18, textAlign:'center' }}>
                {t.greeting}
              </p>
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                {typeOptions.map(opt => (
                  <button key={opt.type} onClick={() => selectType(opt.type)}
                    style={{ padding:'14px 16px', borderRadius:14, border:`2px solid rgba(16,185,129,.28)`, background:'linear-gradient(135deg,rgba(16,185,129,.09),rgba(5,150,105,.09))', cursor:'pointer', textAlign:'left', transition:'all .2s', width:'100%' }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = primaryColor; e.currentTarget.style.transform = 'translateY(-2px)' }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'rgba(16,185,129,.28)'; e.currentTarget.style.transform = 'none' }}>
                    <div style={{ fontFamily:'Rajdhani,sans-serif', fontWeight:900, fontSize:16, color:'#065f46', letterSpacing:'.04em', marginBottom:4 }}>{opt.icon} {opt.title}</div>
                    <div style={{ color:'#64748b', fontSize:12, lineHeight:1.5 }}>{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── Name step ── */}
          {step === 'name' && (
            <div style={{ padding:'22px 20px 24px' }}>
              <div style={{ textAlign:'center', marginBottom:16 }}>
                <div style={{ fontSize:36, marginBottom:8 }}>{typeOptions.find(o => o.type === chatType)?.icon || '💬'}</div>
                <div style={{ fontFamily:'Rajdhani,sans-serif', fontWeight:900, fontSize:15, color:'#0f172a', letterSpacing:'.05em', marginBottom:4 }}>{typeOptions.find(o => o.type === chatType)?.title}</div>
              </div>
              <p style={{ color:'#475569', fontSize:13, lineHeight:1.7, marginBottom:18, textAlign:'center' }}>
                {t.namePrompt}
              </p>
              <div style={{ display:'flex', gap:8, marginBottom:12, alignItems:'center' }}>
                <input
                  type="text" placeholder={listening ? t.nameListen : t.namePH}
                  value={nameInput} onChange={e => setNameInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && submitName()}
                  style={{ ...inpStyle, flex:1, width:'auto', marginBottom:0 }} autoFocus
                />
                <button onClick={startListening} disabled={listening} title={lang==='es' ? 'Di tu nombre' : 'Say your name'}
                  style={{ width:42, height:42, borderRadius:'50%', border:'none', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', background: listening ? grad : 'rgba(16,185,129,.15)', color: listening ? '#fff' : primaryColor, cursor: listening ? 'default' : 'pointer', transition:'all .2s', animation: listening ? 'chatBlink .7s ease-in-out infinite' : 'none' }}>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="1" width="6" height="13" rx="3"/>
                    <path d="M5 10a7 7 0 0 0 14 0"/>
                    <line x1="12" y1="19" x2="12" y2="23"/>
                    <line x1="8" y1="23" x2="16" y2="23"/>
                  </svg>
                </button>
              </div>
              <button onClick={submitName} disabled={!nameInput.trim() || sending} style={{
                width:'100%', padding:'12px', background: nameInput.trim() && !sending ? grad : '#e2e8f0',
                color: nameInput.trim() && !sending ? '#fff' : '#94a3b8', border:'none', borderRadius:10,
                fontWeight:700, fontSize:14, cursor: nameInput.trim() && !sending ? 'pointer' : 'default', transition:'all .2s',
                boxShadow: nameInput.trim() && !sending ? `0 6px 20px ${primaryColor}66` : 'none'
              }}>{sending ? t.starting : t.continueTxt}</button>
            </div>
          )}

          {/* ── Chat step ── */}
          {step === 'chat' && (
            <div style={{ display:'flex', flexDirection:'column', height:390, position:'relative', overflow:'hidden' }}>

              {/* Soccer field background */}
              <div style={{ position:'absolute', inset:0, zIndex:0 }}>
                <svg width="100%" height="100%" viewBox="0 0 354 390" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
                  <rect width="354" height="390" fill="#1a6b2a"/>
                  {[0,2,4,6,8,10].map(i => (
                    <rect key={i} x="0" y={i*38} width="354" height="38" fill="rgba(255,255,255,0.042)"/>
                  ))}
                  <radialGradient id="vig" cx="50%" cy="50%" r="70%">
                    <stop offset="0%" stopColor="transparent"/>
                    <stop offset="100%" stopColor="rgba(0,0,0,0.45)"/>
                  </radialGradient>
                  <rect width="354" height="390" fill="url(#vig)"/>
                  <rect x="16" y="14" width="322" height="362" fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="2.5" rx="1"/>
                  <line x1="16" y1="195" x2="338" y2="195" stroke="rgba(255,255,255,.72)" strokeWidth="2"/>
                  <circle cx="177" cy="195" r="54" fill="none" stroke="rgba(255,255,255,.72)" strokeWidth="2"/>
                  <circle cx="177" cy="195" r="3.5" fill="rgba(255,255,255,.9)"/>
                  <rect x="86" y="14" width="182" height="60" fill="none" stroke="rgba(255,255,255,.62)" strokeWidth="1.8"/>
                  <rect x="116" y="14" width="122" height="26" fill="none" stroke="rgba(255,255,255,.50)" strokeWidth="1.5"/>
                  <circle cx="177" cy="70" r="2.8" fill="rgba(255,255,255,.75)"/>
                  <path d="M 100 74 A 54 54 0 0 1 254 74" fill="none" stroke="rgba(255,255,255,.50)" strokeWidth="1.5"/>
                  <rect x="86" y="316" width="182" height="60" fill="none" stroke="rgba(255,255,255,.62)" strokeWidth="1.8"/>
                  <rect x="116" y="350" width="122" height="26" fill="none" stroke="rgba(255,255,255,.50)" strokeWidth="1.5"/>
                  <circle cx="177" cy="320" r="2.8" fill="rgba(255,255,255,.75)"/>
                  <path d="M 100 316 A 54 54 0 0 0 254 316" fill="none" stroke="rgba(255,255,255,.50)" strokeWidth="1.5"/>
                  <path d="M16 30 A14 14 0 0 1 30 14" fill="none" stroke="rgba(255,255,255,.52)" strokeWidth="1.5"/>
                  <path d="M324 14 A14 14 0 0 1 338 30" fill="none" stroke="rgba(255,255,255,.52)" strokeWidth="1.5"/>
                  <path d="M338 360 A14 14 0 0 1 324 376" fill="none" stroke="rgba(255,255,255,.52)" strokeWidth="1.5"/>
                  <path d="M30 376 A14 14 0 0 1 16 360" fill="none" stroke="rgba(255,255,255,.52)" strokeWidth="1.5"/>
                  <rect x="136" y="7" width="82" height="10" fill="rgba(255,255,255,.12)" stroke="rgba(255,255,255,.45)" strokeWidth="1.2" rx="1"/>
                  <rect x="136" y="373" width="82" height="10" fill="rgba(255,255,255,.12)" stroke="rgba(255,255,255,.45)" strokeWidth="1.2" rx="1"/>
                  <linearGradient id="fadeBtm" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="transparent"/>
                    <stop offset="100%" stopColor="rgba(0,0,0,0.62)"/>
                  </linearGradient>
                  <rect x="0" y="290" width="354" height="100" fill="url(#fadeBtm)"/>
                </svg>
              </div>

              {/* Messages */}
              <div style={{ flex:1, overflowY:'auto', padding:'14px 14px 8px', display:'flex', flexDirection:'column', gap:10, position:'relative', zIndex:1 }}>
                {messages.map((msg, idx) => {
                  const isUser  = msg.from === 'user'
                  const isAdmin = msg.from === 'admin'
                  return (
                    <div key={idx} style={{ display:'flex', flexDirection:'column', alignItems: isUser ? 'flex-end' : 'flex-start', animation:'chatMsgIn .28s ease', gap:2 }}>
                      {!isUser && (
                        <div style={{ display:'flex', alignItems:'center', gap:5, marginLeft:isAdmin?0:38, marginBottom:1 }}>
                          <div style={{ width:22, height:22, borderRadius:'50%', background: isAdmin ? 'linear-gradient(135deg,#4f86f7,#7c3aed)' : 'rgba(255,255,255,.92)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:11, boxShadow:'0 2px 8px rgba(0,0,0,.4)' }}>{isAdmin ? '👤' : brandIcon}</div>
                          <span style={{ fontSize:10, fontWeight:700, color:'rgba(255,255,255,.7)', letterSpacing:'.06em', textTransform:'uppercase' }}>{isAdmin ? 'Admin' : brandName}</span>
                        </div>
                      )}
                      <div style={{ display:'flex', justifyContent: isUser ? 'flex-end' : 'flex-start', width:'100%' }}>
                        <div style={{
                          maxWidth:'78%', padding:'9px 14px',
                          borderRadius: isUser ? '18px 18px 5px 18px' : '18px 18px 18px 5px',
                          background: isUser ? 'rgba(16,185,129,.88)' : isAdmin ? 'rgba(79,134,247,.88)' : 'rgba(255,255,255,.87)',
                          backdropFilter:'blur(10px)', WebkitBackdropFilter:'blur(10px)',
                          color: isUser || isAdmin ? '#fff' : '#0f172a',
                          fontSize:13, lineHeight:1.65, fontWeight:500,
                          boxShadow: isUser
                            ? '0 4px 18px rgba(0,0,0,.38), inset 0 1px 0 rgba(255,255,255,.2)'
                            : isAdmin
                              ? '0 4px 18px rgba(79,134,247,.45), inset 0 1px 0 rgba(255,255,255,.2)'
                              : '0 4px 18px rgba(0,0,0,.28), inset 0 1px 0 rgba(255,255,255,.8)'
                        }}>
                          {msg.voice ? <VoiceBubble url={msg.voice} /> : msg.text}
                        </div>
                      </div>
                    </div>
                  )
                })}
                <div ref={endRef} />
              </div>

              {/* Input bar */}
              <div style={{ padding:'10px 12px', display:'flex', gap:8, alignItems:'center', position:'relative', zIndex:1, background:'rgba(0,0,0,.55)', backdropFilter:'blur(14px)', WebkitBackdropFilter:'blur(14px)', borderTop:'1px solid rgba(255,255,255,.12)' }}>
                {recording ? (
                  <>
                    <button onClick={cancelRecording} style={{ width:32, height:32, borderRadius:'50%', border:'none', background:'rgba(239,68,68,.25)', color:'#f87171', fontSize:15, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>✕</button>
                    <div style={{ flex:1, minWidth:0, display:'flex', alignItems:'center', gap:6, overflow:'hidden' }}>
                      <span style={{ width:8, height:8, borderRadius:'50%', background:'#ef4444', flexShrink:0, animation:'chatBlink .7s ease-in-out infinite' }} />
                      <span style={{ color:'rgba(255,255,255,.9)', fontSize:13, fontWeight:600, flexShrink:0 }}>
                        {`${Math.floor(recDuration/60)}:${String(recDuration%60).padStart(2,'0')}`}
                      </span>
                      <span style={{ color:'rgba(255,255,255,.45)', fontSize:11, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{t.recording}</span>
                    </div>
                    <button onClick={() => { clearInterval(recTimerRef.current); recorderRef.current?.stop() }} disabled={sending}
                      style={{ width:36, height:36, borderRadius:'50%', border:'none', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', background:grad, color:'#fff', fontSize:18, cursor:'pointer' }}>✓</button>
                  </>
                ) : (
                  <>
                    <button onClick={startRecording} disabled={!sessionId || sending} title="Enviar audio"
                      style={{ width:36, height:36, borderRadius:'50%', border:'none', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', background:'rgba(255,255,255,.22)', color:'#fff', cursor: sessionId ? 'pointer' : 'default', transition:'all .2s', opacity: sessionId ? 1 : 0.45 }}>
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="9" y="1" width="6" height="13" rx="3"/>
                        <path d="M5 10a7 7 0 0 0 14 0"/>
                        <line x1="12" y1="19" x2="12" y2="23"/>
                        <line x1="8" y1="23" x2="16" y2="23"/>
                      </svg>
                    </button>
                    <input
                      type="text" placeholder={t.msgPH}
                      value={inputText} onChange={e => setInputText(e.target.value)}
                      onKeyDown={e => e.key==='Enter' && sendMessage()}
                      style={{ flex:1, minWidth:0, boxSizing:'border-box', padding:'9px 14px', border:'1.5px solid rgba(255,255,255,.22)', borderRadius:99, fontSize:13, outline:'none', fontFamily:'inherit', color:'#fff', background:'rgba(255,255,255,.13)' }}
                      autoFocus
                    />
                    <button onClick={sendMessage} disabled={!inputText.trim()} style={{
                      width:38, height:38, borderRadius:'50%', border:'none', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center',
                      background: inputText.trim() ? grad : 'rgba(255,255,255,.15)',
                      color: inputText.trim() ? '#fff' : 'rgba(255,255,255,.35)', cursor: inputText.trim() ? 'pointer' : 'default',
                      fontSize:16, transition:'all .2s', boxShadow: inputText.trim() ? `0 4px 14px ${primaryColor}88` : 'none'
                    }}>➤</button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  )
}
