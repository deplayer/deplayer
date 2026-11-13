import type { IconDefinition } from "@fortawesome/fontawesome-svg-core"
// FontAwesome's own sizing/alignment rules for `svg-inline--fa`. The runtime
// that normally injects them is no longer used (see Icon below).
import "@fortawesome/fontawesome-svg-core/styles.css"
import {
  faSync,
  faStream,
  faSignOutAlt,
  faUser,
  faCopy,
  faPlus,
  faAddressBook,
  faFilter,
  faDownload,
  faCheck,
  faCheckSquare,
  faSquare,
  faBahai,
  faPauseCircle,
  faStepForward,
  faStepBackward,
  faMusic,
  faVideo,
  faMoon,
  faSpinner,
  faCaretRight,
  faCogs,
  faGlobe,
  faLifeRing,
  faPlug,
  faFileAudio,
  faHardDrive,
  faBookmark,
  faSun,
  faDatabase,
  faFilm,
  faScroll,
  faEllipsisV,
  faChevronDown,
  faChevronRight,
  faChevronLeft,
  faMagic,
  faRandom,
  faTowerBroadcast,
  faInfinity,
  faRedo,
  faCompactDisc,
  faStopwatch,
  faMicrophoneAlt,
  faPlusCircle,
  faMinusCircle,
  faArrowLeft,
  faTimes,
  faArrowRight,
  faArrowCircleLeft,
  faArrowCircleRight,
  faFolderPlus,
  faEyeSlash,
  faPlay,
  faTrash,
  faSave,
  faSearch,
  faBars,
  faPlayCircle,
  faCompress,
  faExpand,
  faExclamationTriangle,
  faShareAlt,
  faPalette,
  faList,
  faGrip,
  faHeart,
  faCoffee
} from "@fortawesome/free-solid-svg-icons"
import { faGitlab, faDeezer } from "@fortawesome/free-brands-svg-icons"

const icons = {
  faSync,
  faStream,
  faSignOutAlt,
  faUser,
  faCopy,
  faAddressBook,
  faFilter,
  faPlus,
  faDownload,
  faMusic,
  faVideo,
  faCheck,
  faCheckSquare,
  faSquare,
  faPauseCircle,
  faStepBackward,
  faStepForward,
  faMoon,
  faSpinner,
  faCaretRight,
  faGlobe,
  faCogs,
  faGitlab,
  faLifeRing,
  faPlug,
  faScroll,
  faFileAudio,
  faHardDrive,
  faDatabase,
  faBookmark,
  faSun,
  faFilm,
  faEllipsisV,
  faChevronDown,
  faChevronRight,
  faChevronLeft,
  faMagic,
  faRandom,
  faTowerBroadcast,
  faInfinity,
  faRedo,
  faCompactDisc,
  faStopwatch,
  faMicrophoneAlt,
  faPlusCircle,
  faMinusCircle,
  faEyeSlash,
  faPlay,
  faTimes,
  faTrash,
  faSave,
  faArrowRight,
  faArrowLeft,
  faArrowCircleRight,
  faArrowCircleLeft,
  faPlayCircle,
  faSearch,
  faBars,
  faFolderPlus,
  faBahai,
  faDeezer,
  faCompress,
  faExpand,
  faExclamationTriangle,
  faPalette,
  faShareAlt,
  faList,
  faGrip,
  faHeart,
  faCoffee
}

export type IconType = keyof typeof icons

type Props = {
  icon: keyof typeof icons,
  className?: string,
  fixedWidth?: boolean
  onClick?: () => void
}

/**
 * Renders the icon's path as a plain inline SVG with FontAwesome's markup and
 * classes. FontAwesomeIcon rebuilt the SVG through the FontAwesome runtime on
 * every render, which was a large share of the cost of mounting list rows
 * while scrolling.
 */
const Icon = ({ icon, className, fixedWidth, onClick }: Props) => {
  const definition: IconDefinition = icons[icon]
  const [width, height, , , path] = definition.icon
  return (
    <svg
      aria-hidden='true'
      focusable='false'
      data-prefix={definition.prefix}
      data-icon={definition.iconName}
      role='img'
      xmlns='http://www.w3.org/2000/svg'
      viewBox={`0 0 ${width} ${height}`}
      className={`svg-inline--fa fa-${definition.iconName}${fixedWidth ? ' fa-fw' : ''}${className ? ` ${className}` : ''}`}
      onClick={onClick}
    >
      <path fill='currentColor' d={Array.isArray(path) ? path.join(' ') : path} />
    </svg>
  )
}

export default Icon
