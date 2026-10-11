import HomeContainer from './screens/Home/HomeContainer';

// ponytail: one page, so no router; add react-router with the second page.
export default function App() {
  return (
    <>
      <header className="navbar">
        <nav aria-label="Main">
          <a href="/" aria-current="page">
            Home
          </a>
        </nav>
      </header>
      <HomeContainer />
    </>
  );
}
