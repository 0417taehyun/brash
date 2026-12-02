import { createRoot } from 'react-dom/client';
import DesktopApp from './desktop-app.js';

const root = document.getElementById('root');
if (!root) throw new Error('Desktop root element is missing');
createRoot(root).render(<DesktopApp />);
