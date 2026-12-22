import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Station } from './app/station'
import { ToneEngine } from './audio/engine'
import './index.css'
import { MarketFeed } from './market/feed'
import { idleParams } from './music/mapper'
import { getPreset } from './music/presets'
import { useStation } from './store/station'
import { App } from './ui/App'

const { presetId, tonality } = useStation.getState()
const preset = getPreset(presetId)
const engine = new ToneEngine({ preset, tonality, params: idleParams(preset) })
const station = new Station({ feed: new MarketFeed(), engine })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App station={station} />
  </StrictMode>,
)
