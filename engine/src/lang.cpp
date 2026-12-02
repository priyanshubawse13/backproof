#include "tapebench/lang.hpp"

#include <cctype>
#include <cstdlib>
#include <cstdio>

namespace tb {

// ================================================================ Lexer
Result<std::vector<Token>> lex(std::string_view src) {
    std::vector<Token> out;
    int line = 1, col = 1;
    int depth = 0;  // newlines inside (...) / [...] are insignificant
    std::size_t i = 0;

    auto push = [&](Tok k, std::string text, int l, int c) {
        out.push_back(Token{k, std::move(text), 0, l, c});
    };

    while (i < src.size()) {
        char ch = src[i];
        int l = line, c = col;
        auto advance = [&](std::size_t n = 1) {
            for (std::size_t k = 0; k < n && i < src.size(); ++k) {
                if (src[i] == '\n') { ++line; col = 1; } else { ++col; }
                ++i;
            }
        };

        if (ch == '#' || (ch == '/' && i + 1 < src.size() && src[i + 1] == '/')) {
            while (i < src.size() && src[i] != '\n') advance();
            continue;
        }
        if (ch == '\n') {
            if (depth == 0 && !out.empty() && out.back().kind != Tok::Newline) push(Tok::Newline, "\\n", l, c);
            advance();
            continue;
        }
        if (std::isspace(static_cast<unsigned char>(ch))) { advance(); continue; }

        if (std::isdigit(static_cast<unsigned char>(ch)) ||
            (ch == '.' && i + 1 < src.size() && std::isdigit(static_cast<unsigned char>(src[i + 1])))) {
            std::size_t start = i;
            while (i < src.size() && std::isdigit(static_cast<unsigned char>(src[i]))) advance();
            // A '.' starts a fraction only if not the '..' range operator.
            if (i < src.size() && src[i] == '.' && !(i + 1 < src.size() && src[i + 1] == '.')) {
                advance();
                while (i < src.size() && std::isdigit(static_cast<unsigned char>(src[i]))) advance();
            }
            if (i < src.size() && (src[i] == 'e' || src[i] == 'E')) {
                std::size_t save_i = i; int save_line = line, save_col = col;
                advance();
                if (i < src.size() && (src[i] == '+' || src[i] == '-')) advance();
                if (i < src.size() && std::isdigit(static_cast<unsigned char>(src[i]))) {
                    while (i < src.size() && std::isdigit(static_cast<unsigned char>(src[i]))) advance();
                } else {
                    i = save_i; line = save_line; col = save_col;
                }
            }
            std::string text(src.substr(start, i - start));
            Token t{Tok::Number, text, std::strtod(text.c_str(), nullptr), l, c};
            out.push_back(std::move(t));
            continue;
        }
        if (std::isalpha(static_cast<unsigned char>(ch)) || ch == '_') {
            std::size_t start = i;
            while (i < src.size() && (std::isalnum(static_cast<unsigned char>(src[i])) || src[i] == '_')) advance();
            push(Tok::Ident, std::string(src.substr(start, i - start)), l, c);
            continue;
        }
        if (ch == '"' || ch == '\'') {
            char q = ch;
            advance();
            std::size_t start = i;
            while (i < src.size() && src[i] != q && src[i] != '\n') advance();
            if (i >= src.size() || src[i] != q) return make_error("Unterminated string", l, c);
            std::string text(src.substr(start, i - start));
            advance();
            push(Tok::String, std::move(text), l, c);
            continue;
        }

        auto two = [&](char a, char b) { return ch == a && i + 1 < src.size() && src[i + 1] == b; };
        if (two('.', '.')) { push(Tok::DotDot, "..", l, c); advance(2); continue; }
        if (two('<', '=')) { push(Tok::Le, "<=", l, c); advance(2); continue; }
        if (two('>', '=')) { push(Tok::Ge, ">=", l, c); advance(2); continue; }
        if (two('=', '=')) { push(Tok::EqEq, "==", l, c); advance(2); continue; }
        if (two('!', '=')) { push(Tok::NotEq, "!=", l, c); advance(2); continue; }
        if (two('&', '&')) { push(Tok::Ident, "and", l, c); advance(2); continue; }
        if (two('|', '|')) { push(Tok::Ident, "or", l, c); advance(2); continue; }

        Tok k;
        switch (ch) {
            case '(': k = Tok::LParen; ++depth; break;
            case ')': k = Tok::RParen; if (depth > 0) --depth; break;
            case '[': k = Tok::LBracket; ++depth; break;
            case ']': k = Tok::RBracket; if (depth > 0) --depth; break;
            case ',': k = Tok::Comma; break;
            case '%': k = Tok::Percent; break;
            case '=': k = Tok::Assign; break;
            case '+': k = Tok::Plus; break;
            case '-': k = Tok::Minus; break;
            case '*': k = Tok::Star; break;
            case '/': k = Tok::Slash; break;
            case '<': k = Tok::Lt; break;
            case '>': k = Tok::Gt; break;
            case '!': push(Tok::Ident, "not", l, c); advance(); continue;
            default: {
                std::string msg = "Unexpected character '";
                msg += ch;
                msg += "'";
                return make_error(msg, l, c);
            }
        }
        push(k, std::string(1, ch), l, c);
        advance();
    }
    if (!out.empty() && out.back().kind != Tok::Newline) out.push_back(Token{Tok::Newline, "\\n", 0, line, col});
    out.push_back(Token{Tok::End, "", 0, line, col});
    return out;
}

// ================================================================ to_source
namespace {
std::string fmt_number(double v) {
    char buf[32];
    std::snprintf(buf, sizeof buf, "%.10g", v);
    return buf;
}

int precedence_of(const std::string& op) {
    if (op == "or") return 1;
    if (op == "and") return 2;
    if (op == "<" || op == "<=" || op == ">" || op == ">=" || op == "==" || op == "!=") return 4;
    if (op == "+" || op == "-") return 5;
    if (op == "*" || op == "/") return 6;
    return 0;
}
}  // namespace

std::string to_source(const Node& n) {
    switch (n.kind) {
        case NodeKind::Number: return fmt_number(n.number);
        case NodeKind::Ident: return n.name;
        case NodeKind::Unary:
            return n.name == "not" ? "not " + to_source(*n.kids[0]) : n.name + to_source(*n.kids[0]);
        case NodeKind::Binary: {
            auto wrap = [&](const Node& k, bool right) {
                std::string s = to_source(k);
                if (k.kind == NodeKind::Binary) {
                    int pk = precedence_of(k.name), pn = precedence_of(n.name);
                    if (pk < pn || (right && pk == pn)) s = "(" + s + ")";
                }
                return s;
            };
            return wrap(*n.kids[0], false) + " " + n.name + " " + wrap(*n.kids[1], true);
        }
        case NodeKind::Call: {
            std::string s = n.name + "(";
            for (std::size_t i = 0; i < n.kids.size(); ++i) {
                if (i) s += ", ";
                s += to_source(*n.kids[i]);
            }
            return s + ")";
        }
        case NodeKind::Index: return to_source(*n.kids[0]) + "[" + to_source(*n.kids[1]) + "]";
    }
    return "";
}

// ================================================================ Parser
namespace {

class Parser {
public:
    explicit Parser(std::vector<Token> toks) : t_(std::move(toks)) {}

    Result<Program> run() {
        Program prog;
        skip_newlines();
        while (peek().kind != Tok::End) {
            if (auto err = statement(prog)) return *err;
            if (peek().kind != Tok::Newline && peek().kind != Tok::End)
                return err_here("Expected end of line after statement, found '" + peek().text + "'");
            skip_newlines();
        }
        if (!prog.entry_long && !prog.entry_short)
            return make_error("Strategy needs at least one 'entry long when ...' or 'entry short when ...' rule");
        return prog;
    }

private:
    std::vector<Token> t_;
    std::size_t p_ = 0;

    const Token& peek(std::size_t k = 0) const { return t_[std::min(p_ + k, t_.size() - 1)]; }
    const Token& next() { const Token& t = t_[p_]; if (p_ + 1 < t_.size()) ++p_; return t; }
    bool is_ident(const char* word, std::size_t k = 0) const {
        return peek(k).kind == Tok::Ident && peek(k).text == word;
    }
    void skip_newlines() { while (peek().kind == Tok::Newline) next(); }
    Error err_here(std::string msg) const { return make_error(std::move(msg), peek().line, peek().col); }

    std::optional<Error> expect_ident(const char* word) {
        if (!is_ident(word)) return err_here(std::string("Expected '") + word + "', found '" + peek().text + "'");
        next();
        return std::nullopt;
    }

    // statement := param | entry | exit | stop_loss | take_profit | trailing_stop | size | max_bars | plot
    std::optional<Error> statement(Program& prog) {
        const Token& head = peek();
        if (head.kind != Tok::Ident) return err_here("Expected a statement (entry, exit, param, stop_loss, ...)");
        const std::string kw = head.text;

        if (kw == "param") return param_stmt(prog);
        if (kw == "entry" || kw == "exit") {
            next();
            std::string side;
            if (is_ident("long") || is_ident("short")) side = next().text;
            else return err_here("Expected 'long' or 'short' after '" + kw + "'");
            if (auto e = expect_ident("when")) return e;
            auto expr = expression();
            if (!expr) return expr.error();
            NodePtr* slot = kw == "entry" ? (side == "long" ? &prog.entry_long : &prog.entry_short)
                                          : (side == "long" ? &prog.exit_long : &prog.exit_short);
            if (*slot) return make_error("Duplicate '" + kw + " " + side + "' rule. Combine the conditions with 'or'",
                                         head.line, head.col);
            *slot = std::move(expr).value();
            return std::nullopt;
        }
        if (kw == "stop_loss" || kw == "take_profit" || kw == "trailing_stop" || kw == "size") {
            next();
            auto v = percent_value();
            if (!v) return v.error();
            double f = v.value();
            if (kw == "size") {
                if (f <= 0 || f > 10) return make_error("size must be between 0% and 1000%", head.line, head.col);
                prog.size = f;
            } else {
                if (f <= 0 || f >= 10) return make_error(kw + " must be a positive percentage", head.line, head.col);
                if (kw == "stop_loss") prog.stop_loss = f;
                else if (kw == "take_profit") prog.take_profit = f;
                else prog.trailing_stop = f;
            }
            return std::nullopt;
        }
        if (kw == "max_bars") {
            next();
            if (peek().kind != Tok::Number) return err_here("Expected a number of bars");
            double v = next().number;
            if (v < 1) return make_error("max_bars must be >= 1", head.line, head.col);
            prog.max_bars = static_cast<int>(v);
            return std::nullopt;
        }
        if (kw == "plot") {
            next();
            auto expr = expression();
            if (!expr) return expr.error();
            Plot pl;
            pl.expr = std::move(expr).value();
            if (is_ident("as")) {
                next();
                if (peek().kind != Tok::String) return err_here("Expected a quoted label after 'as'");
                pl.label = next().text;
            } else {
                pl.label = to_source(*pl.expr);
            }
            if (prog.plots.size() >= 8) return make_error("At most 8 plot lines are supported", head.line, head.col);
            prog.plots.push_back(std::move(pl));
            return std::nullopt;
        }
        return make_error("Unknown statement '" + kw + "'", head.line, head.col);
    }

    Result<double> signed_number() {
        double sign = 1;
        if (peek().kind == Tok::Minus) { next(); sign = -1; }
        if (peek().kind != Tok::Number) return err_here("Expected a number");
        return sign * next().number;
    }

    Result<double> percent_value() {
        auto n = signed_number();
        if (!n) return n.error();
        if (peek().kind == Tok::Percent) { next(); return n.value() / 100.0; }
        // Bare numbers > 1 are read as percentages (stop_loss 5 == 5%); <= 1 as fractions.
        return n.value() > 1 ? n.value() / 100.0 : n.value();
    }

    std::optional<Error> param_stmt(Program& prog) {
        const Token& head = next();  // 'param'
        if (peek().kind != Tok::Ident) return err_here("Expected a parameter name");
        Param p;
        p.line = head.line;
        p.name = next().text;
        static const char* reserved[] = {"open", "high", "low", "close", "volume", "hl2", "hlc3", "ohlc4",
                                         "bar_index", "and", "or", "not", "true", "false", "when", "in", "step"};
        for (const char* r : reserved)
            if (p.name == r) return make_error("'" + p.name + "' is a reserved name", head.line, head.col);
        if (prog.find_param(p.name)) return make_error("Parameter '" + p.name + "' is declared twice", head.line, head.col);
        if (peek().kind != Tok::Assign) return err_here("Expected '=' after parameter name");
        next();
        auto v = signed_number();
        if (!v) return v.error();
        p.value = v.value();
        if (is_ident("in")) {
            next();
            auto lo = signed_number();
            if (!lo) return lo.error();
            if (peek().kind != Tok::DotDot) return err_here("Expected '..' in range (e.g. 5..50)");
            next();
            auto hi = signed_number();
            if (!hi) return hi.error();
            p.has_range = true;
            p.lo = lo.value();
            p.hi = hi.value();
            p.step = 1;
            if (is_ident("step")) {
                next();
                auto st = signed_number();
                if (!st) return st.error();
                p.step = st.value();
            }
            if (p.hi < p.lo) return make_error("Range upper bound is below lower bound", head.line, head.col);
            if (p.step <= 0) return make_error("step must be positive", head.line, head.col);
        }
        prog.params.push_back(std::move(p));
        return std::nullopt;
    }

    // ---------------- Pratt expression parser
    static int infix_bp(const Token& t) {
        switch (t.kind) {
            case Tok::Lt: case Tok::Le: case Tok::Gt: case Tok::Ge: case Tok::EqEq: case Tok::NotEq: return 4;
            case Tok::Plus: case Tok::Minus: return 5;
            case Tok::Star: case Tok::Slash: return 6;
            case Tok::LBracket: return 8;
            case Tok::Ident:
                if (t.text == "or") return 1;
                if (t.text == "and") return 2;
                return 0;
            default: return 0;
        }
    }

    Result<NodePtr> expression(int min_bp = 0) {
        auto lhs_r = prefix();
        if (!lhs_r) return lhs_r.error();
        NodePtr lhs = std::move(lhs_r).value();

        for (;;) {
            const Token& op = peek();
            int bp = infix_bp(op);
            if (bp == 0 || bp <= min_bp) break;
            next();
            if (op.kind == Tok::LBracket) {
                auto idx = expression();
                if (!idx) return idx.error();
                if (peek().kind != Tok::RBracket) return err_here("Expected ']'");
                next();
                auto n = std::make_unique<Node>();
                n->kind = NodeKind::Index;
                n->line = op.line; n->col = op.col;
                n->kids.push_back(std::move(lhs));
                n->kids.push_back(std::move(idx).value());
                lhs = std::move(n);
                continue;
            }
            // Allow a line break after a binary operator.
            skip_newlines();
            auto rhs = expression(bp);  // left-associative
            if (!rhs) return rhs.error();
            auto n = std::make_unique<Node>();
            n->kind = NodeKind::Binary;
            n->name = op.text;
            n->line = op.line; n->col = op.col;
            n->kids.push_back(std::move(lhs));
            n->kids.push_back(std::move(rhs).value());
            lhs = std::move(n);
        }
        return lhs;
    }

    Result<NodePtr> prefix() {
        const Token& t = peek();
        auto n = std::make_unique<Node>();
        n->line = t.line; n->col = t.col;
        switch (t.kind) {
            case Tok::Number:
                next();
                n->kind = NodeKind::Number;
                n->number = t.number;
                if (peek().kind == Tok::Percent) { next(); n->number /= 100.0; }
                return n;
            case Tok::Minus: {
                next();
                auto operand = expression(7);
                if (!operand) return operand.error();
                n->kind = NodeKind::Unary;
                n->name = "-";
                n->kids.push_back(std::move(operand).value());
                return n;
            }
            case Tok::LParen: {
                next();
                auto inner = expression();
                if (!inner) return inner.error();
                if (peek().kind != Tok::RParen) return err_here("Expected ')'");
                next();
                return inner;
            }
            case Tok::Ident: {
                std::string name = t.text;
                next();
                if (name == "not") {
                    auto operand = expression(3);
                    if (!operand) return operand.error();
                    n->kind = NodeKind::Unary;
                    n->name = "not";
                    n->kids.push_back(std::move(operand).value());
                    return n;
                }
                if (name == "true" || name == "false") {
                    n->kind = NodeKind::Number;
                    n->number = name == "true" ? 1.0 : 0.0;
                    return n;
                }
                if (name == "and" || name == "or" || name == "when")
                    return make_error("Unexpected keyword '" + name + "'", t.line, t.col);
                if (peek().kind == Tok::LParen) {
                    next();
                    n->kind = NodeKind::Call;
                    n->name = name;
                    if (peek().kind != Tok::RParen) {
                        for (;;) {
                            auto arg = expression();
                            if (!arg) return arg.error();
                            n->kids.push_back(std::move(arg).value());
                            if (peek().kind == Tok::Comma) { next(); continue; }
                            break;
                        }
                    }
                    if (peek().kind != Tok::RParen) return err_here("Expected ',' or ')' in call to " + name);
                    next();
                    return n;
                }
                n->kind = NodeKind::Ident;
                n->name = name;
                return n;
            }
            case Tok::Newline:
            case Tok::End: {
                // Point at the end of the last real token rather than the next line.
                const Token& prev = p_ > 0 ? t_[p_ - 1] : t;
                std::size_t k = p_;
                while (k > 0 && (t_[k - 1].kind == Tok::Newline)) --k;
                const Token& last = k > 0 ? t_[k - 1] : prev;
                return make_error("Expression is incomplete", last.line, last.col + static_cast<int>(last.text.size()));
            }
            default:
                return err_here("Unexpected '" + t.text + "' in expression");
        }
    }
};

}  // namespace

Result<Program> parse_program(std::string_view src) {
    auto toks = lex(src);
    if (!toks) return toks.error();
    Parser p(std::move(toks).value());
    return p.run();
}

}  // namespace tb
