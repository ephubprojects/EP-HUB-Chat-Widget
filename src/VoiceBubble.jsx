import { useState, useRef } from 'react'

// Custom audio player used inside chat message bubbles for voice messages.
export default function VoiceBubble({ url }) {
  const [playing,  setPlaying]  = useState(false)
  const [progress, setProgress] = useState(0)
  const [duration, setDuration] = useState(0)
  const audioRef = useRef(null)

  function toggle() {
    const a = audioRef.current
    if (!a) return
    if (playing) { a.pause(); setPlaying(false) }
    else { a.play().catch(() => {}); setPlaying(true) }
  }

  const fmt = s => `${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`

  return (
    <div style={{ display:'flex', alignItems:'center', gap:8, minWidth:160 }}>
      <audio ref={audioRef} src={url}
        onEnded={() => { setPlaying(false); setProgress(0) }}
        onTimeUpdate={e => setProgress(e.target.currentTime / (e.target.duration || 1) * 100)}
        onLoadedMetadata={e => setDuration(e.target.duration)} />
      <button onClick={toggle} style={{ width:32, height:32, borderRadius:'50%', border:'none', background:'rgba(255,255,255,.28)', color:'#fff', fontSize:13, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, transition:'background .15s' }}>
        {playing ? '⏸' : '▶'}
      </button>
      <div style={{ flex:1, height:3, background:'rgba(255,255,255,.25)', borderRadius:99, overflow:'hidden' }}>
        <div style={{ width:`${progress}%`, height:'100%', background:'rgba(255,255,255,.9)', borderRadius:99, transition:'width .12s linear' }} />
      </div>
      <span style={{ fontSize:10, color:'rgba(255,255,255,.75)', flexShrink:0 }}>
        {fmt(playing ? (audioRef.current?.currentTime || 0) : duration)}
      </span>
    </div>
  )
}
