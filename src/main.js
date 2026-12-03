import { t, translate } from './i18n.js'

translate()
const status = document.querySelector('#status')
const details = document.querySelector('#details')
status.textContent = t('checking')
try {
  const response = await fetch('/api/health')
  const health = await response.json()
  details.textContent = JSON.stringify(health, null, 2)
  status.textContent = response.ok ? t(health.phase === 'ready' ? 'ready' : 'packaged') : t('unavailable')
} catch {
  status.textContent = t('unavailable')
  details.textContent = ''
}
