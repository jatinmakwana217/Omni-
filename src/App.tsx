import { ErrorBoundary } from './components/ErrorBoundary';
import { OmniRouteControlPlane } from './components/OmniRouteControlPlane';

export default function App() {
  return (
    <ErrorBoundary>
      <OmniRouteControlPlane />
    </ErrorBoundary>
  );
}
