import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import ChatWidget from './ChatWidget'
import ChatAdmin  from './ChatAdmin'

// ─── CSS animations required by chat components ───────────────────────────────
const style = document.createElement('style')
style.textContent = `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Inter', sans-serif; }
  @keyframes chatPulse {
    0%,100% { transform:scale(1); box-shadow:0 8px 32px rgba(16,185,129,.5),0 0 0 0 rgba(16,185,129,.55); }
    50%      { transform:scale(1.07); box-shadow:0 12px 40px rgba(16,185,129,.7),0 0 0 14px rgba(16,185,129,0); }
  }
  @keyframes chatBlink  { 0%,100% { opacity:1; } 50% { opacity:.25; } }
  @keyframes chatFadeIn { from { opacity:0; transform:translateY(24px) scale(.94); } to { opacity:1; transform:translateY(0) scale(1); } }
  @keyframes chatMsgIn  { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
  @keyframes chatBallSpin { 0% { transform:rotate(0deg); } 100% { transform:rotate(360deg); } }
  @keyframes soccerFloat {
    0%,100% { transform:translateY(0) rotate(0deg); opacity:.13; }
    33%      { transform:translateY(-22px) rotate(130deg); opacity:.22; }
    66%      { transform:translateY(-10px) rotate(260deg); opacity:.17; }
  }
`
document.head.appendChild(style)

// ─── Routing ──────────────────────────────────────────────────────────────────
// /#chatadmin-TOKEN  →  Admin view
// anything else      →  Demo page with floating ChatWidget
const adminMatch = window.location.hash.match(/^#chatadmin-(.+)$/)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {adminMatch ? (
      <ChatAdmin token={adminMatch[1]} />
    ) : (
      // Demo page — replace this with your actual site content.
      // Just keep <ChatWidget /> anywhere on your page and it floats.
      <div style={{ minHeight:'100vh', background:'linear-gradient(135deg,#0f2027,#203a43,#2c5364)', display:'flex', alignItems:'center', justifyContent:'center' }}>
        <div style={{ textAlign:'center', color:'#fff', fontFamily:'Inter,sans-serif' }}>
          <div style={{ fontSize:64, marginBottom:16 }}>💬</div>
          <h1 style={{ fontSize:28, fontWeight:700, marginBottom:8 }}>Chat Widget Demo</h1>
          <p style={{ color:'rgba(255,255,255,.6)', fontSize:14 }}>The chat bubble is in the bottom-right corner.</p>
        </div>
        {/* ── Drop ChatWidget into any page like this ── */}
        <ChatWidget
          brandName="Your Brand"
          brandIcon="💬"
          primaryColor="#10b981"
        />
      </div>
    )}
  </StrictMode>
)
