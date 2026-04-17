import { render, screen } from "@testing-library/react";
import App from "./App";

test("renders curalink navigation", () => {
  render(<App />);
  expect(screen.getByText(/Research Studio/i)).toBeInTheDocument();
});
