import { createRoot } from 'react-dom/client';
import { Club } from '../app/club';
import { connect } from '../lib/host';
connect(()=>createRoot(document.getElementById('game')!).render(<Club />));
