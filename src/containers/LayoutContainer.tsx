import * as React from 'react'
import { useDispatch, useSelector } from 'react-redux'
import Sidebar from '../components/Sidebar/Sidebar'
import Topbar from '../components/Topbar/Topbar'
import SearchButton from '../components/Buttons/SearchButton'
import Placeholder from '../components/Player/Placeholder'
import ReloadPrompt from '../components/ReloadPrompt'
import type { State } from '../reducers'
import { ToastContainer } from 'react-toastify'
import 'react-toastify/dist/ReactToastify.css'
import RightPanelContainer from './RightPanelContainer'
// Butterchurn and its presets are ~800 KB and the visualizer is off by
// default: load them only when a visuals mode is turned on.
const ButterchurnVisualizer = React.lazy(() => import('../components/ButterchurnVisualizer'))
const VisualizerPanel = React.lazy(() => import('../components/Player/VisualizerPanel'))
import { panelContainerStyleFromPosition } from '../components/Player/panelPosition'
import { useAudioElement } from '../hooks/useAudioElement'
import { useUIStore } from '../stores/uiStore'
import { CSSTransition } from 'react-transition-group'

interface LayoutProps {
  children: React.ReactNode
}

const Layout = ({ children }: LayoutProps) => {
  const dispatch = useDispatch()
  const backgroundImage = useUIStore((s) => s.backgroundImage)
  const mqlMatch = useUIStore((s) => s.mqlMatch)
  const visualsMode = useUIStore((s) => s.visualsMode)
  const setVisualsMode = useUIStore((s) => s.setVisualsMode)
  const panelPositionRight = useUIStore((s) => s.panelPositionRight)
  const panelPositionBottom = useUIStore((s) => s.panelPositionBottom)
  const panelPositionTop = useUIStore((s) => s.panelPositionTop)
  const setPanelPosition = useUIStore((s) => s.setPanelPosition)
  const fullscreen = useSelector((state: State) => state.player.fullscreen)
  // RTG 4.4.5 calls ReactDOM.findDOMNode unless nodeRef is provided; React 19
  // removed findDOMNode, so the ref is mandatory here.
  const panelRef = React.useRef<HTMLDivElement>(null)

  const internalPlayer = useAudioElement()

  const panelContainerStyle = panelContainerStyleFromPosition(
    panelPositionRight,
    panelPositionBottom,
    panelPositionTop
  )

  const background = backgroundImage && (
    <>
      <div className='bg-handler before:bg-base-200/70'></div>
      {/* No `glass` class here: its backdrop-filter blurred the whole viewport
          again on every frame (it sits at the bottom, so there is nothing
          behind it to blur) and capped scrolling at ~20 fps. */}
      <div
        className='absolute w-full h-full bg-cover bg-center bg-no-repeat bg-fixed'
        style={{ backgroundImage: `url(${backgroundImage})`, filter: 'blur(10px)' }}
      />
    </>
  )

  return (
    <>
      {background}
      <ToastContainer theme='dark' />
      <Sidebar>
        <ReloadPrompt />
        <Topbar>
          <SearchButton />
        </Topbar>
        <main className='layout-contents z-10'>
          {children}
        </main>
        <Placeholder mqlMatch={mqlMatch} />
      </Sidebar>
      {internalPlayer && visualsMode === 'ambient' && (
        <React.Suspense fallback={null}>
          <ButterchurnVisualizer
            playerRef={internalPlayer}
            fullscreen={fullscreen}
            width={window.innerWidth}
            height={window.innerHeight}
            pixelRatio={0.75}
            dispatch={dispatch}
          />
        </React.Suspense>
      )}

      {internalPlayer && visualsMode === 'panel' && (
        <div className='visualizer-panel-container' style={panelContainerStyle}>
          <CSSTransition
            in={true}
            appear={true}
            timeout={{ enter: 300, exit: 200 }}
            classNames='visualizerPanel'
            unmountOnExit
            nodeRef={panelRef}
          >
            <div ref={panelRef} className='w-full h-full'>
              <React.Suspense fallback={null}>
                <VisualizerPanel
                  playerRef={internalPlayer}
                  pixelRatio={0.75}
                  onClose={() => setVisualsMode('off')}
                  onPositionChange={(right, bottom, top) => setPanelPosition(right, bottom, top)}
                />
              </React.Suspense>
            </div>
          </CSSTransition>
        </div>
      )}
      <RightPanelContainer />
    </>
  )
}

export default Layout
