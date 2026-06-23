import { initializeApp }                                              from 'firebase/app'
import { getFirestore, doc, setDoc, getDoc, addDoc, deleteDoc,
         collection, serverTimestamp, onSnapshot }                    from 'firebase/firestore'
import { getStorage, ref as sRef, uploadBytes, getDownloadURL }       from 'firebase/storage'
import { getMessaging, getToken }                                      from 'firebase/messaging'

// ─── PASTE YOUR FIREBASE CONFIG HERE (or use .env variables) ─────────────────
const firebaseConfig = {
  apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId:             import.meta.env.VITE_FIREBASE_APP_ID,
}
// ─────────────────────────────────────────────────────────────────────────────

let _app, db, storage, messaging

try {
  _app    = initializeApp(firebaseConfig)
  db      = getFirestore(_app)
  storage = getStorage(_app)
} catch (e) { console.error('Firebase init:', e) }

// Messaging init is separate — fails silently on unsupported browsers (iOS <16.4)
try { if (_app) messaging = getMessaging(_app) } catch(e) {}

export {
  db, storage, messaging,
  // Firestore helpers re-exported so components import from one place
  doc, setDoc, getDoc, addDoc, deleteDoc, collection, serverTimestamp, onSnapshot,
  // Storage helpers
  sRef, uploadBytes, getDownloadURL,
  // Messaging helpers
  getToken,
}
