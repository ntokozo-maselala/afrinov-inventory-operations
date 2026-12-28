// What Materials and an item's page show a role that doesn't see stock (F18-2):
// the catalogue holds every item's stock and unit cost, so it is for whoever
// sees the stock reports, as Stock and Movements are.
import { useAuth } from '../auth';
import { NoAccess } from './NoAccess';
import { reportsFallback } from '../lib/clientRole';

export function NoCatalogueAccess({ title, action = 'see the materials catalogue' }: { title: string; action?: string }) {
  const roles = useAuth().user?.roles;
  return <NoAccess title={title} action={action} section={reportsFallback(roles)} />;
}
