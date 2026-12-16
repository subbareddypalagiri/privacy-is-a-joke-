import React from 'react';
import ReactDOM from 'react-dom/client';
import LandingPage from './LandingPage';
import { MobileShieldApp } from './MobileShieldApp';
import { NativeVpnBridge } from '../core/native_vpn_bridge';
import './index.css';

const isAndroidApp =
  NativeVpnBridge.isNativeAndroid() ||
  new URLSearchParams(window.location.search).get('mobile') === '1';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isAndroidApp ? <MobileShieldApp /> : <LandingPage />}
  </React.StrictMode>
);
