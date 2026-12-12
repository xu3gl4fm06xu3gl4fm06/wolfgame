import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import { applyTheme, storedThemeId } from './theme.js';
import './styles.css';

// V9：渲染前先套用記住的主題，避免重新整理時閃一下預設色。
applyTheme(storedThemeId());

const container = document.getElementById('root');
if (!container) throw new Error('找不到 #root 掛載點');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
