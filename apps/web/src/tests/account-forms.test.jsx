import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { LoginForm, ProfileEditor } from "../components/genie/account";

afterEach(cleanup);

describe("account form validation and budget editing", () => {
  it.each(["name.example.com", "name@example", "name@@example.com", "name@example..com", "name@example.c"])(
    "blocks malformed signup email %s before preferences",
    (email) => {
      const submit = vi.fn();
      render(<LoginForm signup onSubmit={submit} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: email } });
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
      fireEvent.click(screen.getByRole("button", { name: "Create account" }));
      expect(submit).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email address");
    }
  );

  it("normalizes valid addresses without requiring a .com domain and rejects short passwords", () => {
    const submit = vi.fn();
    render(<LoginForm signup onSubmit={submit} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: "Name@Example.in" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("8 and 200");
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(submit).toHaveBeenCalledWith({ email: "name@example.in", password: "test-password" });
  });

  it("does not submit while editing the budget, saves only after the button, and confirms success", async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(<ProfileEditor profile={{city:"Bengaluru",diet:"veg",budget:500,address:"Test address",allergens:[]}} onSave={save}/>);
    const budget = screen.getByRole("spinbutton", { name: /Default meal budget/ });
    fireEvent.change(budget, { target: { value: "750" } });
    expect(fireEvent.keyDown(budget, { key: "Enter" })).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(budget).toHaveValue(750);
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ budget: 750 })));
    expect(await screen.findByText("Preferences saved.")).toBeVisible();
    fireEvent.change(budget, { target: { value: "800" } });
    expect(screen.queryByText("Preferences saved.")).toBeNull();
  });
});

