import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import CompareInput from './compare/Input';
import CompareRunPage from './compare/Run';
import History from './History';
import FeedbackList from './FeedbackList';
import Home from './Home';
import './index.css';
import Layout from './Layout';
import LookupInput from './lookup/Input';
import LookupRunPage from './lookup/Run';
import { Empty, LinkButton } from './ui';

const client = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });
const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/lich-su', element: <History /> },
      { path: '/so-sanh', element: <CompareInput /> },
      { path: '/so-sanh/:id', element: <CompareRunPage /> },
      { path: '/tra-cuu', element: <LookupInput /> },
      { path: '/tra-cuu/:id', element: <LookupRunPage /> },
      { path: '/phan-hoi', element: <FeedbackList /> },
      { path: '*', element: <Empty icon="search" title="Không có trang này" action={<LinkButton to="/">Về trang chủ</LinkButton>} /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>
  </StrictMode>,
);
