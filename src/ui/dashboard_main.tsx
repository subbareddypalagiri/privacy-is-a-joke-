import React from 'react';
import ReactDOM from 'react-dom/client';
import { Dashboard } from './Dashboard';
import { MobileShieldApp } from './MobileShieldApp';
import { NativeVpnBridge } from '../core/native_vpn_bridge';
import './index.css';

const isAndroidApp = NativeVpnBridge.isNativeAndroid();

const root = document.getElementById('root');
if (root) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      {isAndroidApp ? <MobileShieldApp /> : <Dashboard />}
    </React.StrictMode>
  );
}
