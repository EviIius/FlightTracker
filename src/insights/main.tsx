import '@fontsource/b612/400.css';
import '@fontsource/b612/700.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { InsightsPage } from './InsightsPage.tsx';
import './insights.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <InsightsPage />
  </StrictMode>,
);
