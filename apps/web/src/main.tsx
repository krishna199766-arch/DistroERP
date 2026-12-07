import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth';
import App from './App';
import ShopApp from './shop/ShopApp';
import RepApp from './rep/RepApp';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        {/* Customer web ordering (module 34): its own sign-in, apart from the staff app */}
        <Route path="/shop/*" element={<ShopApp />} />
        {/* Sales rep app (module 33): for the phone, its own sign-in, works offline */}
        <Route path="/rep/*" element={<RepApp />} />
        <Route
          path="*"
          element={
            <AuthProvider>
              <App />
            </AuthProvider>
          }
        />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
