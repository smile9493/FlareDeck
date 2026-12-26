import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { applyMotionPref, motionEnabled } from './motion';
import './styles.css';

applyMotionPref(motionEnabled());

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
