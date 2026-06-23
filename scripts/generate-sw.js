// Generates public/firebase-messaging-sw.js from environment variables.
// Runs before every build (locally reads .env, on Netlify uses process.env).
import { writeFileSync, readFileSync, existsSync } from 'fs'

// Load .env for local development
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^([^#][^=]*)=(.*)$/)
    if (m) process.env[m[1].trim()] = m[2].trim()
  }
}

const {
  VITE_FIREBASE_API_KEY:             apiKey,
  VITE_FIREBASE_AUTH_DOMAIN:         authDomain,
  VITE_FIREBASE_PROJECT_ID:          projectId,
  VITE_FIREBASE_STORAGE_BUCKET:      storageBucket,
  VITE_FIREBASE_MESSAGING_SENDER_ID: messagingSenderId,
  VITE_FIREBASE_APP_ID:              appId
} = process.env

if (!apiKey) {
  console.error('❌  VITE_FIREBASE_API_KEY not set — cannot generate service worker')
  process.exit(1)
}

const sw = `// Auto-generated at build time — do not edit manually
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js')
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js')

firebase.initializeApp({
  apiKey:            '${apiKey}',
  authDomain:        '${authDomain}',
  projectId:         '${projectId}',
  storageBucket:     '${storageBucket}',
  messagingSenderId: '${messagingSenderId}',
  appId:             '${appId}'
})

const messaging = firebase.messaging()

messaging.onBackgroundMessage(payload => {
  const { title, body } = payload.notification || {}
  self.registration.showNotification(title || 'Chat', {
    body:               body || 'Nuevo mensaje',
    icon:               '/favicon.ico',
    badge:              '/favicon.ico',
    tag:                payload.data?.sessionId || 'chat',
    renotify:           true,
    requireInteraction: true,
    data:               payload.data || {}
  })
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if (client.url.includes(self.location.origin) && 'focus' in client) return client.focus()
      }
      if (clients.openWindow) return clients.openWindow('/')
    })
  )
})
`

writeFileSync('public/firebase-messaging-sw.js', sw)
console.log('✓  public/firebase-messaging-sw.js generated')
