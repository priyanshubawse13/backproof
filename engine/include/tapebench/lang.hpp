// The Tapebench strategy language: lexer, AST and Pratt parser.
//
//   # Golden cross with an RSI filter
//   param fast = 20 in 5..50 step 5
//   param slow = 50 in 20..200 step 10
//   entry long when crossover(sma(close, fast), sma(close, slow)) and rsi(close, 14) < 70
//   exit long when crossunder(sma(close, fast), sma(close, slow))
//   stop_loss 5%
//   take_profit 12%
//   plot sma(close, fast)
//
#pragma once

#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "tapebench/core.hpp"

namespace tb {

enum class Tok {
    Number, Ident, String,
    LParen, RParen, LBracket, RBracket, Comma, Percent, DotDot, Assign,
    Plus, Minus, Star, Slash,
    Lt, Le, Gt, Ge, EqEq, NotEq,
    Newline, End,
};

struct Token {
    Tok kind;
    std::string text;
    double number = 0;
    int line = 1, col = 1;
};

Result<std::vector<Token>> lex(std::string_view src);

// ---------------------------------------------------------------- AST
enum class NodeKind { Number, Ident, Unary, Binary, Call, Index };

struct Node {
    NodeKind kind;
    double number = 0;          // Number
    std::string name;           // Ident / Call (function name) / Unary, Binary (operator)
    std::vector<std::unique_ptr<Node>> kids;
    int line = 0, col = 0;
};
using NodePtr = std::unique_ptr<Node>;

/// Renders an AST back to canonical source text (used for plot labels and cache keys).
std::string to_source(const Node& n);

struct Param {
    std::string name;
    double value = 0;
    // Optional sweep range for the optimizer.
    bool has_range = false;
    double lo = 0, hi = 0, step = 1;
    int line = 0;
};

struct Plot {
    NodePtr expr;
    std::string label;
};

struct Program {
    std::vector<Param> params;
    NodePtr entry_long, exit_long, entry_short, exit_short;
    std::optional<double> stop_loss;      // fraction, e.g. 0.05
    std::optional<double> take_profit;    // fraction
    std::optional<double> trailing_stop;  // fraction
    std::optional<double> size;           // fraction of equity per position
    std::optional<int> max_bars;          // time-based exit
    std::vector<Plot> plots;

    [[nodiscard]] const Param* find_param(std::string_view name) const {
        for (const auto& p : params)
            if (p.name == name) return &p;
        return nullptr;
    }
};

Result<Program> parse_program(std::string_view src);

}  // namespace tb
