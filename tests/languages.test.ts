import { describe, expect, it } from "vitest";
import { chunkFile, findSymbols } from "../src/indexer/chunk.js";

const names = (file: string, code: string) =>
  findSymbols(code.split("\n"), file.slice(file.lastIndexOf("."))).map((s) => s.name);

describe("functions and classes in other languages", () => {
  it("Java: classes, methods, constructors and generics, but not calls", () => {
    const code = `package com.example.auth;

import java.util.List;

@RestController
public class AuthController {
    private final UserService users;

    public AuthController(UserService users) {
        this.users = users;
    }

    @PostMapping("/login")
    public ResponseEntity<Token> login(@RequestBody LoginRequest req) {
        if (req.email() == null) {
            throw new BadRequestException("email");
        }
        Token token = users.authenticate(req.email(), req.password());
        return ResponseEntity.ok(token);
    }

    public static <T> List<T> page(List<T> items, int size) {
        return items.subList(0, Math.min(size, items.size()));
    }

    private record LoginRequest(String email, String password) {}
}`;
    expect(names("AuthController.java", code)).toEqual(["AuthController", "AuthController", "login", "page", "LoginRequest"]);
  });

  it("C#: namespaces, classes, async and expression-bodied methods", () => {
    const code = `namespace Shop.Orders
{
    public sealed class OrderService
    {
        public async Task<Order> PlaceOrderAsync(Cart cart)
        {
            var total = cart.Items.Sum(i => i.Price);
            await _db.SaveChangesAsync();
            return new Order(total);
        }

        private static decimal ApplyDiscount(decimal total) => total * 0.9m;
    }
}`;
    expect(names("OrderService.cs", code)).toEqual(["Shop.Orders", "OrderService", "PlaceOrderAsync", "ApplyDiscount"]);
  });

  it("C and C++: functions, classes and methods, not prototypes or calls", () => {
    const c = `#include <stdio.h>

static int helper(int x);

int binary_search(const int *arr, int n, int target) {
    int lo = 0, hi = n - 1;
    printf("searching\\n");
    return helper(lo + hi);
}

int main(int argc, char **argv) {
    return binary_search(NULL, 0, 1);
}`;
    expect(names("search.c", c)).toEqual(["binary_search", "main"]);
    const cpp = `class Graph {
public:
    void addEdge(int u, int v) {
        adj[u].push_back(v);
    }
    std::vector<int> bfs(int start) const {
        std::vector<int> dist(n, -1);  // distance from start
        std::queue<int> q;
        return {};
    }
};

int Graph::degree(int u) {
    return adj[u].size();
}`;
    expect(names("graph.cpp", cpp)).toEqual(["Graph", "addEdge", "bfs", "Graph::degree"]);
  });

  it("Go: functions, methods with receivers and types", () => {
    const code = `package auth

type Service struct {
	store Store
}

func NewService(s Store) *Service {
	return &Service{store: s}
}

func (s *Service) Login(email, password string) (string, error) {
	user, err := s.store.FindByEmail(email)
	return user.ID, err
}`;
    expect(names("auth.go", code)).toEqual(["Service", "NewService", "Login"]);
  });

  it("Kotlin: classes, objects and fun, including extensions", () => {
    const code = `data class User(val email: String)

object TokenStore {
    fun save(token: String) {}
}

suspend fun User.login(password: String): Boolean {
    return true
}`;
    expect(names("User.kt", code)).toEqual(["User", "TokenStore", "save", "login"]);
  });

  it("PHP: classes and functions with modifiers", () => {
    const code = `<?php
final class LoginController
{
    public function __invoke(Request $request): Response
    {
        return $this->attempt($request);
    }

    private static function attempt(Request $request): bool
    {
        return true;
    }
}

function helper() {}`;
    expect(names("LoginController.php", code)).toEqual(["LoginController", "__invoke", "attempt", "helper"]);
  });

  it("Rust, Ruby, Swift and Dart", () => {
    expect(names("lib.rs", "pub struct Cart {}\nimpl Cart {\n    pub async fn checkout(&self) {}\n}\nfn main() {}")).toEqual([
      "Cart", "Cart", "checkout", "main",
    ]);
    expect(names("user.rb", "class User < ApplicationRecord\n  def self.find_by_email(e)\n  end\n  def admin?\n  end\nend")).toEqual([
      "User", "find_by_email", "admin?",
    ]);
    expect(names("Login.swift", "struct LoginView: View {\n    func submit() {}\n    private static func validate() -> Bool { true }\n}")).toEqual([
      "LoginView", "submit", "validate",
    ]);
    expect(names("login.dart", "class LoginPage extends StatelessWidget {\n  Widget build(BuildContext context) {\n    return Text('hi');\n  }\n}\nvoid main() {\n  runApp(App());\n}")).toEqual([
      "LoginPage", "build", "main",
    ]);
  });

  it("labels search sections in a long Java class by method", () => {
    const methods = Array.from({ length: 6 }, (_, i) =>
      [`    public int step${i}(int x) {`, ...Array.from({ length: 14 }, () => "        x = x + 1;"), "        return x;", "    }"].join("\n"),
    );
    const code = ["public class Pipeline {", ...methods, "}"].join("\n");
    const chunks = chunkFile("Pipeline.java", code);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.symbols.length).toBeGreaterThan(0);
    expect(chunks.at(-1)?.symbols).toContain("step5");
  });
});
