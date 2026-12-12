import { createRoot } from 'react-dom/client';
import { AppRoot, initializeApp } from './app/Root';
import './styles/index.css';

initializeApp();
createRoot(document.getElementById('root')!).render(<AppRoot />);
