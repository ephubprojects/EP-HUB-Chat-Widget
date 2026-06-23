const { onDocumentWritten } = require('firebase-functions/v2/firestore')
const { onSchedule }        = require('firebase-functions/v2/scheduler')
const { initializeApp }     = require('firebase-admin/app')
const { getFirestore }      = require('firebase-admin/firestore')
const { getMessaging }      = require('firebase-admin/messaging')
const { getStorage }        = require('firebase-admin/storage')

initializeApp()

// Fires whenever a chatSession document is created or updated.
// Sends an FCM push to the admin's device when a new user message arrives.
exports.notifyAdminOnChat = onDocumentWritten(
  'chatSessions/{sessionId}',
  async event => {
    const before = event.data?.before?.data() || {}
    const after  = event.data?.after?.data()
    if (!after) return   // document deleted

    const beforeMsgs = before.messages || []
    const afterMsgs  = after.messages  || []

    if (afterMsgs.length <= beforeMsgs.length) return   // no new messages

    const newMsgs  = afterMsgs.slice(beforeMsgs.length)
    const userMsgs = newMsgs.filter(m => m.from === 'user')
    if (userMsgs.length === 0) return   // only admin/system messages added

    // Get stored FCM token for the admin
    const tokenSnap = await getFirestore().doc('settings/chatAdminAccess').get()
    if (!tokenSnap.exists) return
    const fcmToken = tokenSnap.data().fcmToken
    if (!fcmToken) return

    const lastMsg  = userMsgs[userMsgs.length - 1]
    const msgBody  = lastMsg.voice ? '🎙 Mensaje de voz' : lastMsg.text
    const userName = after.userName || 'Usuario'
    const isNew    = beforeMsgs.length === 0

    const message = {
      token: fcmToken,
      notification: {
        title: isNew ? `🆕 ${userName} inició un chat` : `💬 ${userName}`,
        body:  msgBody
      },
      data: {
        sessionId: event.params.sessionId
      },
      webpush: {
        notification: {
          icon:               '/favicon.ico',
          badge:              '/favicon.ico',
          tag:                event.params.sessionId,
          renotify:           'true',
          requireInteraction: 'true'
        },
        fcmOptions: { link: '/' }
      }
    }

    try {
      await getMessaging().send(message)
    } catch (err) {
      // Stale token — clear it so we don't keep retrying
      if (err.code === 'messaging/registration-token-not-registered') {
        await getFirestore()
          .doc('settings/chatAdminAccess')
          .update({ fcmToken: null })
      }
    }
  }
)

// Runs every 24 hours — deletes chatVoice files older than 15 days.
exports.cleanupOldVoiceFiles = onSchedule('every 24 hours', async () => {
  const bucket  = getStorage().bucket()
  const [files] = await bucket.getFiles({ prefix: 'chatVoice/' })
  const cutoff  = Date.now() - 15 * 24 * 60 * 60 * 1000

  const stale = files.filter(f => {
    const created = new Date(f.metadata.timeCreated).getTime()
    return created < cutoff
  })

  if (stale.length === 0) return

  await Promise.all(stale.map(f => f.delete()))
  console.log(`Deleted ${stale.length} voice file(s) older than 15 days`)
})
