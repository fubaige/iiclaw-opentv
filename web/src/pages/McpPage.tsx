import { useEffect } from 'react';
import { McpView } from '../components/home/McpView';
import { useAppStore } from '../store/useAppStore';

export function McpPage() {
  const refreshAgents = useAppStore((s) => s.refreshAgents);
  const refreshMcpConfig = useAppStore((s) => s.refreshMcpConfig);

  useEffect(() => {
    void refreshAgents();
    void refreshMcpConfig();
  }, [refreshAgents, refreshMcpConfig]);

  return <McpView />;
}

export default McpPage;
