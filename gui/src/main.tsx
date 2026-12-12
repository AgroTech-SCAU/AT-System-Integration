import { createRoot } from 'react-dom/client'
import App from './App'
import {StudioMotion} from './motion'
import './style.css'
import './studio.css'
import './workflow.css'
import './pages/ros-workbench.css'
import './motion.css'
import './workbench.css'

createRoot(document.getElementById('root')!).render(<StudioMotion><App /></StudioMotion>)
