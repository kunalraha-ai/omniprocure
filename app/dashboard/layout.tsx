import { WorkspaceProvider } from '@/components/workspace-data'
import { WorkspaceShell } from '@/components/workspace-shell'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <WorkspaceProvider>
      <WorkspaceShell>{children}</WorkspaceShell>
    </WorkspaceProvider>
  )
}
