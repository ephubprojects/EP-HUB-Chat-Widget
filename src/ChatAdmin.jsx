import { useState, useEffect, useRef } from 'react'
import {
  db, storage, messaging,
  doc, setDoc, getDoc, deleteDoc, collection, serverTimestamp, onSnapshot,
  sRef, uploadBytes, getDownloadURL,
  getToken,
} from './firebase'
import VoiceBubble from './VoiceBubble'

// ─── ChatAdmin ────────────────────────────────────────────────────────────────
// Mobile admin view accessed via /#chatadmin-TOKEN
// Before using: create Firestore doc settings/chatAdminAccess with fields:
//   { token: "your-secret-token", enabled: true }
// Share the URL: https://your-site.netlify.app/#chatadmin-your-secret-token
export default function ChatAdmin({ token }) {
  const [verified,       setVerified]       = useState(null) // null=loading
  const [sessions,       setSessions]       = useState([])
  const [activeId,       setActiveId]       = useState(null)
  const [replyText,      setReplyText]      = useState('')
  const [sending,        setSending]        = useState(false)
  const [confirmDelete,  setConfirmDelete]  = useState(null)
  const [admRecording,   setAdmRecording]   = useState(false)
  const [admRecDuration, setAdmRecDuration] = useState(0)
  const admRecorderRef = useRef(null)
  const admChunksRef   = useRef([])
  const admRecTimerRef = useRef(null)
  const [pushStatus,     setPushStatus]     = useState('checking')
  const endRef          = useRef(null)
  const prevSessionsRef = useRef([])
  const firstLoadRef    = useRef(true)
  const audioCtxRef     = useRef(null)

  // Verify token against Firestore
  useEffect(() => {
    getDoc(doc(db,'settings','chatAdminAccess')).then(snap => {
      setVerified(snap.exists() && snap.data().token === token && snap.data().enabled !== false)
    }).catch(() => setVerified(false))
  }, [token])

  // Check push permission state on mount (do not request — let the user tap the button)
  useEffect(() => {
    if (!verified) return
    const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY

    if (!('serviceWorker' in navigator)) { setPushStatus('no-sw');    return }
    if (!('Notification'  in window))    { setPushStatus('no-notif'); return }
    if (!vapidKey)                        { setPushStatus('no-vapid'); return }
    if (!messaging)                       { setPushStatus('no-msg');   return }

    if (Notification.permission === 'granted') {
      activatePush()
    } else if (Notification.permission === 'denied') {
      setPushStatus('denied')
    } else {
      setPushStatus('prompt')
    }

    // Unlock AudioContext on first touch (iOS requirement)
    function unlockAudio() {
      try {
        if (!audioCtxRef.current) {
          audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)()
        }
        if (audioCtxRef.current.state === 'suspended') audioCtxRef.current.resume()
      } catch(e) {}
    }
    document.addEventListener('touchstart', unlockAudio, { once: true })
    document.addEventListener('click',      unlockAudio, { once: true })
    return () => {
      document.removeEventListener('touchstart', unlockAudio)
      document.removeEventListener('click',      unlockAudio)
    }
  }, [verified])

  // Request permission and register FCM token — called only from user tap
  async function activatePush() {
    try {
      const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY
      if (!messaging || !vapidKey) return
      setPushStatus('checking')
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission()
      if (permission !== 'granted') { setPushStatus('denied'); return }
      await navigator.serviceWorker.register('/firebase-messaging-sw.js')
      const swReg    = await navigator.serviceWorker.ready
      const fcmToken = await getToken(messaging, { vapidKey, serviceWorkerRegistration: swReg })
      if (fcmToken) {
        await setDoc(doc(db,'settings','chatAdminAccess'), { fcmToken }, { merge: true })
        setPushStatus('active')
      } else {
        setPushStatus('denied')
      }
    } catch(e) {
      setPushStatus('denied')
    }
  }

  function playNotifSound() {
    try {
      const ctx = audioCtxRef.current
      if (!ctx || ctx.state === 'suspended') return
      const osc  = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.connect(gain); gain.connect(ctx.destination)
      osc.type = 'sine'
      osc.frequency.setValueAtTime(880, ctx.currentTime)
      osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.35)
      gain.gain.setValueAtTime(0.5, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4)
      osc.start(ctx.currentTime)
      osc.stop(ctx.currentTime + 0.4)
    } catch(e) {}
  }

  // Live sessions listener
  useEffect(() => {
    if (!verified) return
    const unsub = onSnapshot(collection(db,'chatSessions'), snap => {
      setSessions(
        snap.docs.map(d => ({ id:d.id, ...d.data() })).sort((a,b) => {
          const at = a.lastActivity?.seconds || a.createdAt?.seconds || 0
          const bt = b.lastActivity?.seconds || b.createdAt?.seconds || 0
          return bt - at
        })
      )
    }, () => {})
    return unsub
  }, [verified])

  // VIP alert on new user messages
  useEffect(() => {
    if (firstLoadRef.current) {
      firstLoadRef.current = false
      prevSessionsRef.current = sessions
      return
    }
    const prev = prevSessionsRef.current
    let triggered = false
    for (const s of sessions) {
      const prevS     = prev.find(p => p.id === s.id)
      const prevCount = prevS ? (prevS.messages || []).length : 0
      const curMsgs   = s.messages || []
      if (curMsgs.length > prevCount) {
        const newMsgs    = curMsgs.slice(prevCount)
        const hasUserMsg = newMsgs.some(m => m.from === 'user')
        if (hasUserMsg && !triggered) {
          triggered = true
          if ('vibrate' in navigator) navigator.vibrate([150, 50, 150, 50, 200])
          playNotifSound()
          if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
            const lastUserMsg = newMsgs.filter(m => m.from === 'user').slice(-1)[0]
            try {
              const notif = new Notification(s.userName || 'Usuario', {
                body: lastUserMsg.voice ? '🎙 Mensaje de voz' : lastUserMsg.text,
                tag: s.id, renotify: true
              })
              notif.onclick = () => { window.focus(); setActiveId(s.id) }
            } catch(e) {}
          }
        }
      }
    }
    const unreadCount = sessions.filter(x => !x.read).length
    if ('setAppBadge' in navigator) {
      unreadCount > 0
        ? navigator.setAppBadge(unreadCount).catch(() => {})
        : navigator.clearAppBadge().catch(() => {})
    }
    prevSessionsRef.current = sessions
  }, [sessions])

  useEffect(() => { endRef.current?.scrollIntoView({ behavior:'smooth' }) }, [activeId, sessions])

  async function markRead(id) {
    await setDoc(doc(db,'chatSessions',id), { read:true }, { merge:true }).catch(()=>{})
  }

  async function openSession(id) {
    setActiveId(id); setReplyText('')
    markRead(id)
  }

  async function sendReply() {
    const text = replyText.trim()
    if (!text || !activeId || sending) return
    setSending(true)
    setReplyText('')
    const s = sessions.find(x => x.id === activeId)
    if (s) {
      const adminMsg = { from:'admin', text, ts:Date.now() }
      const updated  = [...(s.messages || []), adminMsg]
      try {
        await setDoc(doc(db,'chatSessions',activeId), { messages:updated, lastActivity:serverTimestamp(), read:true }, { merge:true })
      } catch(e) {}
    }
    setSending(false)
  }

  async function startAdmRecording() {
    if (!activeId) return
    try {
      const stream   = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm'
                     : MediaRecorder.isTypeSupported('audio/mp4')  ? 'audio/mp4' : ''
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {})
      admChunksRef.current = []
      recorder.ondataavailable = e => { if (e.data.size > 0) admChunksRef.current.push(e.data) }
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop())
        const blob = new Blob(admChunksRef.current, { type: mimeType || 'audio/webm' })
        uploadAdmVoice(blob, mimeType || 'audio/webm')
      }
      recorder.start()
      admRecorderRef.current = recorder
      setAdmRecording(true)
      setAdmRecDuration(0)
      admRecTimerRef.current = setInterval(() => setAdmRecDuration(d => d + 1), 1000)
    } catch(e) {}
  }

  function cancelAdmRecording() {
    clearInterval(admRecTimerRef.current)
    setAdmRecording(false)
    if (admRecorderRef.current) {
      admRecorderRef.current.onstop = null
      try { admRecorderRef.current.stream?.getTracks().forEach(t => t.stop()) } catch(e) {}
      try { admRecorderRef.current.stop() } catch(e) {}
    }
  }

  async function uploadAdmVoice(blob, mimeType) {
    if (!activeId) return
    setSending(true)
    try {
      const s = sessions.find(x => x.id === activeId)
      if (!s) return
      const ext     = mimeType.includes('mp4') ? 'mp4' : 'webm'
      const path    = `chatVoice/${activeId}/${Date.now()}.${ext}`
      const ref     = sRef(storage, path)
      await uploadBytes(ref, blob)
      const voiceUrl = await getDownloadURL(ref)
      const adminMsg = { from:'admin', voice: voiceUrl, ts: Date.now() }
      const updated  = [...(s.messages || []), adminMsg]
      await setDoc(doc(db,'chatSessions',activeId), { messages:updated, lastActivity:serverTimestamp(), read:true }, { merge:true })
    } catch(e) {}
    setSending(false)
    setAdmRecording(false)
  }

  async function deleteSession(id) {
    await deleteDoc(doc(db,'chatSessions',id)).catch(() => {})
    setConfirmDelete(null)
    if (activeId === id) setActiveId(null)
  }

  const activeSession = sessions.find(x => x.id === activeId)
  const unread = sessions.filter(s => !s.read).length

  const navBar = (
    <div style={{ background:'linear-gradient(135deg,#059669,#065f46)', padding:'env(safe-area-inset-top,12px) 18px 14px', display:'flex', alignItems:'center', gap:12, position:'sticky', top:0, zIndex:10, boxShadow:'0 4px 20px rgba(0,0,0,.35)' }}>
      {activeId && (
        <button onClick={() => setActiveId(null)} style={{ background:'rgba(255,255,255,.18)', border:'none', color:'#fff', width:34, height:34, borderRadius:'50%', cursor:'pointer', fontSize:16, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>←</button>
      )}
      <div style={{ width:36, height:36, borderRadius:'50%', background:'rgba(255,255,255,.22)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:20, flexShrink:0 }}>💬</div>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontFamily:'Rajdhani,sans-serif', fontWeight:900, color:'#fff', fontSize:17, letterSpacing:'.1em', lineHeight:1 }}>
          {activeSession ? activeSession.userName : 'CHAT ADMIN'}
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:5, marginTop:3 }}>
          <span style={{ width:6, height:6, borderRadius:'50%', background:'#a7f3d0', display:'inline-block', animation:'chatBlink 1.6s ease-in-out infinite' }} />
          <span style={{ color:'rgba(255,255,255,.85)', fontSize:10, fontWeight:700, letterSpacing:'.08em' }}>
            {activeSession
              ? (activeSession.type === 'admin' ? '👨‍💼 Admin Chat' : '💬 Support')
              : `EN VIVO · ${sessions.length} conversacion${sessions.length!==1?'es':''}`}
          </span>
          {pushStatus === 'prompt' ? (
            <button onClick={activatePush} style={{ padding:'3px 10px', borderRadius:99, border:'none', background:'#facc15', color:'#78350f', fontSize:10, fontWeight:900, cursor:'pointer', letterSpacing:'.04em', animation:'chatBlink 1.4s ease-in-out infinite' }}>
              🔔 ACTIVAR PUSH
            </button>
          ) : (
            <span style={{ fontSize:10, fontWeight:700, letterSpacing:'.06em', color: pushStatus==='active' ? '#a7f3d0' : ['denied','no-sw','no-notif','no-vapid','no-msg'].includes(pushStatus) ? '#fca5a5' : 'rgba(255,255,255,.45)' }}>
              {pushStatus==='active'   ? '🔔 Push ON'
              :pushStatus==='denied'   ? '🔕 Permitir en Ajustes'
              :pushStatus==='no-vapid' ? '🔕 Falta VAPID key'
              :pushStatus==='no-sw'    ? '🔕 SW no soportado'
              :pushStatus==='no-notif' ? '🔕 Notif no soportado'
              :pushStatus==='no-msg'   ? '🔕 FCM no soportado'
              :                          '⏳ Push…'}
            </span>
          )}
        </div>
      </div>
      {activeId && (
        <button onClick={() => deleteSession(activeId)}
          style={{ background:'rgba(239,68,68,.18)', border:'1px solid rgba(239,68,68,.35)', color:'#f87171', width:34, height:34, borderRadius:'50%', cursor:'pointer', fontSize:15, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}
          title="Eliminar conversación">🗑</button>
      )}
      {!activeId && unread > 0 && (
        <div style={{ background:'#22c55e', color:'#fff', borderRadius:99, minWidth:24, height:24, display:'flex', alignItems:'center', justifyContent:'center', fontSize:12, fontWeight:900, padding:'0 6px', boxShadow:'0 0 12px rgba(34,197,94,.8)' }}>{unread}</div>
      )}
    </div>
  )

  // ── Loading / invalid ──
  if (verified === null) return (
    <div style={{ minHeight:'100dvh', background:'#080b14', display:'flex', alignItems:'center', justifyContent:'center' }}>
      <div style={{ textAlign:'center' }}>
        <div style={{ fontSize:52, marginBottom:12, animation:'chatBallSpin 1.8s linear infinite' }}>💬</div>
        <div style={{ color:'#475569', fontSize:14 }}>Verificando acceso…</div>
      </div>
    </div>
  )

  if (verified === false) return (
    <div style={{ minHeight:'100dvh', background:'#080b14', display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
      <div style={{ textAlign:'center' }}>
        <div style={{ fontSize:52, marginBottom:16 }}>🔒</div>
        <div style={{ fontFamily:'Rajdhani,sans-serif', fontSize:22, fontWeight:900, color:'#f87171', marginBottom:8 }}>Acceso No Válido</div>
        <div style={{ color:'#475569', fontSize:13 }}>Este enlace ha expirado o no es válido.</div>
      </div>
    </div>
  )

  // ── Conversation view ──
  if (activeSession) return (
    <div style={{ minHeight:'100dvh', background:'#080b14', display:'flex', flexDirection:'column' }}>
      {navBar}
      <div style={{ flex:1, position:'relative', overflow:'hidden', display:'flex', flexDirection:'column' }}>
        {/* Field SVG background */}
        <div style={{ position:'absolute', inset:0 }}>
          <svg width="100%" height="100%" viewBox="0 0 390 700" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
            <rect width="390" height="700" fill="#145222"/>
            {[0,2,4,6,8,10,12,14,16].map(i => <rect key={i} x="0" y={i*46} width="390" height="46" fill="rgba(255,255,255,0.038)"/>)}
            <radialGradient id="v2" cx="50%" cy="50%" r="70%"><stop offset="0%" stopColor="transparent"/><stop offset="100%" stopColor="rgba(0,0,0,0.5)"/></radialGradient>
            <rect width="390" height="700" fill="url(#v2)"/>
            <rect x="18" y="14" width="354" height="672" fill="none" stroke="rgba(255,255,255,.65)" strokeWidth="2.5" rx="1"/>
            <line x1="18" y1="350" x2="372" y2="350" stroke="rgba(255,255,255,.65)" strokeWidth="2"/>
            <circle cx="195" cy="350" r="62" fill="none" stroke="rgba(255,255,255,.65)" strokeWidth="2"/>
            <circle cx="195" cy="350" r="4" fill="rgba(255,255,255,.9)"/>
            <rect x="96" y="14" width="198" height="66" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="1.8"/>
            <rect x="126" y="14" width="138" height="28" fill="none" stroke="rgba(255,255,255,.42)" strokeWidth="1.5"/>
            <rect x="96" y="620" width="198" height="66" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="1.8"/>
            <rect x="126" y="658" width="138" height="28" fill="none" stroke="rgba(255,255,255,.42)" strokeWidth="1.5"/>
            <linearGradient id="fb2" x1="0" y1="0" x2="0" y2="1"><stop offset="60%" stopColor="transparent"/><stop offset="100%" stopColor="rgba(0,0,0,0.7)"/></linearGradient>
            <rect x="0" y="500" width="390" height="200" fill="url(#fb2)"/>
          </svg>
        </div>
        {/* Messages */}
        <div style={{ flex:1, overflowY:'auto', padding:'16px 14px 8px', display:'flex', flexDirection:'column', gap:10, position:'relative', zIndex:1 }}>
          {(activeSession.messages||[]).map((msg, idx) => {
            const isUser = msg.from === 'user'
            const isAdm  = msg.from === 'admin'
            return (
              <div key={idx} style={{ display:'flex', flexDirection:'column', alignItems: isUser ? 'flex-end' : 'flex-start', gap:2 }}>
                {!isUser && (
                  <div style={{ display:'flex', alignItems:'center', gap:5, marginBottom:1 }}>
                    <div style={{ width:22, height:22, borderRadius:'50%', background: isAdm ? 'linear-gradient(135deg,#4f86f7,#7c3aed)' : 'rgba(255,255,255,.9)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:11 }}>{isAdm ? '👤' : '💬'}</div>
                    <span style={{ fontSize:10, fontWeight:700, color:'rgba(255,255,255,.65)', letterSpacing:'.06em', textTransform:'uppercase' }}>{isAdm ? 'Admin' : 'Support'}</span>
                  </div>
                )}
                <div style={{ maxWidth:'80%', padding:'10px 14px', borderRadius: isUser ? '18px 18px 5px 18px' : '18px 18px 18px 5px', background: isUser ? 'rgba(16,185,129,.85)' : isAdm ? 'rgba(79,134,247,.85)' : 'rgba(255,255,255,.86)', backdropFilter:'blur(10px)', WebkitBackdropFilter:'blur(10px)', color: isUser || isAdm ? '#fff' : '#0f172a', fontSize:14, lineHeight:1.65, fontWeight:500, boxShadow:'0 4px 18px rgba(0,0,0,.35)' }}>
                  {msg.voice ? <VoiceBubble url={msg.voice} /> : msg.text}
                </div>
              </div>
            )
          })}
          <div ref={endRef} />
        </div>
        {/* Reply bar */}
        <div style={{ padding:'10px 14px calc(env(safe-area-inset-bottom,0px) + 10px)', background:'rgba(0,0,0,.65)', backdropFilter:'blur(16px)', WebkitBackdropFilter:'blur(16px)', borderTop:'1px solid rgba(255,255,255,.1)', display:'flex', gap:10, position:'relative', zIndex:1 }}>
          {admRecording ? (
            <>
              <button onClick={cancelAdmRecording} style={{ width:38, height:38, borderRadius:'50%', border:'none', background:'rgba(239,68,68,.25)', color:'#f87171', fontSize:16, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>✕</button>
              <div style={{ flex:1, minWidth:0, display:'flex', alignItems:'center', gap:8, overflow:'hidden' }}>
                <span style={{ width:9, height:9, borderRadius:'50%', background:'#ef4444', flexShrink:0, animation:'chatBlink .7s ease-in-out infinite' }} />
                <span style={{ color:'rgba(255,255,255,.9)', fontSize:14, fontWeight:600, flexShrink:0 }}>
                  {`${Math.floor(admRecDuration/60)}:${String(admRecDuration%60).padStart(2,'0')}`}
                </span>
                <span style={{ color:'rgba(255,255,255,.45)', fontSize:11, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>Grabando…</span>
              </div>
              <button onClick={() => { clearInterval(admRecTimerRef.current); admRecorderRef.current?.stop() }} disabled={sending} style={{ width:44, height:44, borderRadius:'50%', border:'none', background:'linear-gradient(135deg,#4f86f7,#7c3aed)', color:'#fff', fontSize:20, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>✓</button>
            </>
          ) : (
            <>
              <button onClick={startAdmRecording} style={{ width:40, height:40, borderRadius:'50%', border:'none', background:'rgba(255,255,255,.1)', color:'rgba(255,255,255,.7)', fontSize:18, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, transition:'all .2s' }}>🎙</button>
              <input
                type="text" placeholder="Responder al usuario…"
                value={replyText} onChange={e => setReplyText(e.target.value)}
                onKeyDown={e => e.key==='Enter' && sendReply()}
                style={{ flex:1, minWidth:0, boxSizing:'border-box', padding:'11px 16px', background:'rgba(255,255,255,.12)', border:'1.5px solid rgba(255,255,255,.2)', borderRadius:99, color:'#fff', fontSize:14, outline:'none', fontFamily:'inherit' }}
                autoFocus
              />
              <button onClick={sendReply} disabled={!replyText.trim()||sending} style={{ width:44, height:44, borderRadius:'50%', border:'none', background: replyText.trim() ? 'linear-gradient(135deg,#4f86f7,#7c3aed)' : 'rgba(255,255,255,.12)', color: replyText.trim() ? '#fff' : 'rgba(255,255,255,.3)', cursor: replyText.trim() ? 'pointer' : 'default', fontSize:18, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, transition:'all .2s', boxShadow: replyText.trim() ? '0 4px 16px rgba(79,134,247,.5)' : 'none' }}>➤</button>
            </>
          )}
        </div>
      </div>
    </div>
  )

  // ── Session list ──
  return (
    <div style={{ minHeight:'100dvh', background:'#080b14', display:'flex', flexDirection:'column' }}>
      {navBar}
      <div style={{ flex:1, padding:'16px 14px', display:'flex', flexDirection:'column', gap:10, overflowY:'auto' }}>
        {sessions.length === 0 ? (
          <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', textAlign:'center', padding:'60px 20px' }}>
            <div style={{ fontSize:64, marginBottom:16, animation:'soccerFloat 4s ease-in-out infinite' }}>💬</div>
            <div style={{ fontFamily:'Rajdhani,sans-serif', fontSize:20, fontWeight:900, color:'#475569', marginBottom:8 }}>SIN MENSAJES AÚN</div>
            <div style={{ color:'#334155', fontSize:13 }}>Las conversaciones aparecerán aquí en tiempo real</div>
          </div>
        ) : sessions.map(s => {
          const last = (s.messages||[]).slice(-1)[0]
          const dt   = s.lastActivity?.toDate?.() || s.createdAt?.toDate?.()
          const timeStr = dt ? dt.toLocaleString('es-US',{hour:'2-digit',minute:'2-digit'}) : ''
          const isConfirming = confirmDelete === s.id
          return (
            <div key={s.id}
              onClick={() => { if (isConfirming) { setConfirmDelete(null); return } openSession(s.id) }}
              style={{ background: s.read ? 'rgba(255,255,255,.04)' : 'rgba(34,197,94,.07)', border:`1.5px solid ${isConfirming ? 'rgba(239,68,68,.45)' : s.read ? 'rgba(255,255,255,.08)' : 'rgba(34,197,94,.3)'}`, borderRadius:16, padding:'14px 16px', cursor:'pointer', display:'flex', gap:14, alignItems:'flex-start', transition:'all .2s' }}
              onMouseEnter={e=>e.currentTarget.style.background=s.read?'rgba(255,255,255,.07)':'rgba(34,197,94,.11)'}
              onMouseLeave={e=>e.currentTarget.style.background=isConfirming?'rgba(239,68,68,.06)':s.read?'rgba(255,255,255,.04)':'rgba(34,197,94,.07)'}>
              <div style={{ width:46, height:46, borderRadius:'50%', background:'linear-gradient(135deg,#10b981,#059669)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:22, flexShrink:0, boxShadow:'0 4px 14px rgba(0,0,0,.4)', position:'relative' }}>
                💬
                {!s.read && <span style={{ position:'absolute', top:0, right:0, width:13, height:13, borderRadius:'50%', background:'#22c55e', border:'2px solid #080b14', boxShadow:'0 0 8px rgba(34,197,94,.8)' }} />}
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:6, marginBottom:3 }}>
                  <span style={{ color:'#e2e8f0', fontWeight:700, fontSize:15, fontFamily:'Rajdhani,sans-serif', letterSpacing:'.03em', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{s.userName || 'Anónimo'}</span>
                  <div style={{ display:'flex', alignItems:'center', gap:6, flexShrink:0 }}>
                    <span style={{ color:'#475569', fontSize:11 }}>{timeStr}</span>
                    {isConfirming ? (
                      <button onClick={e => { e.stopPropagation(); deleteSession(s.id) }}
                        style={{ padding:'3px 10px', borderRadius:99, border:'none', background:'#ef4444', color:'#fff', fontSize:11, fontWeight:700, cursor:'pointer', letterSpacing:'.04em' }}>
                        Borrar
                      </button>
                    ) : (
                      <button onClick={e => { e.stopPropagation(); setConfirmDelete(s.id) }}
                        style={{ width:28, height:28, borderRadius:'50%', border:'none', background:'rgba(255,255,255,.07)', color:'rgba(255,255,255,.35)', fontSize:13, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', transition:'all .18s' }}
                        onMouseEnter={e=>{ e.currentTarget.style.background='rgba(239,68,68,.22)'; e.currentTarget.style.color='#f87171' }}
                        onMouseLeave={e=>{ e.currentTarget.style.background='rgba(255,255,255,.07)'; e.currentTarget.style.color='rgba(255,255,255,.35)' }}>
                        🗑
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ color:'#64748b', fontSize:12, marginBottom:4 }}>💬 {s.type || 'Support'}</div>
                {last && <div style={{ color: s.read ? '#475569' : '#94a3b8', fontSize:13, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', fontWeight: s.read ? 400 : 600 }}>
                  {last.from==='admin' ? '↩ Tú: ' : ''}{last.voice ? '🎙 Mensaje de voz' : last.text}
                </div>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
