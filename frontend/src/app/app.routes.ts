import { Routes } from '@angular/router';
import { LoginComponent } from './features/auth/login/login';
import { DiagramList } from './features/diagrams/diagram-list/diagram-list';
import { DiagramEditor } from './features/diagrams/diagram-editor/diagram-editor';

export const routes: Routes = [
  { path: 'login', component: LoginComponent },
  { path: '', pathMatch: 'full', redirectTo: 'diagrams' },
  { path: 'diagrams', component: DiagramList },
  { path: 'diagrams/:id', component: DiagramEditor },
  { path: '**', redirectTo: 'diagrams' }
];
