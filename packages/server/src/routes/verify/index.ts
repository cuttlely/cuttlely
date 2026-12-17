import express from 'express'
import apikeyController from '../../controllers/apikey'
import { cliSession, cliLogout } from '../../services/accessKeys/cliSession'
const router = express.Router()

router.get('/apikey/cli-session', cliSession)
router.delete('/apikey/cli-session', cliLogout)

// READ
router.get('/apikey/', apikeyController.verifyApiKey)
router.get('/apikey/:apikey', apikeyController.refuseApiKeyInUrl)

export default router
