import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HomePage from './HomePage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

describe('HomePage', () => {
  it('renders the cockpit headline and operator sections', () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(
      screen.getByRole('heading', { name: /bot cockpit and assisted override controls/i })
    ).toBeInTheDocument();

    expect(screen.getByText(/activity bar/i)).toBeInTheDocument();
    expect(screen.getByText(/stage/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stop/i })).toBeInTheDocument();
  });
});
