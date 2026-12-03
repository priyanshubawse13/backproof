#include "backproof/csv.hpp"
#include "test.hpp"

using namespace tb;

TEST("csv: civil date round-trip") {
    for (int64_t d = -800000; d <= 800000; d += 997) {
        int64_t y; unsigned m, dd;
        civil_from_days(d, y, m, dd);
        CHECK(days_from_civil(y, m, dd) == d);
    }
    CHECK(days_from_civil(1970, 1, 1) == 0);
    CHECK(days_from_civil(2000, 3, 1) == 11017);
}

TEST("csv: timestamp formats") {
    int64_t t = 0;
    REQUIRE(parse_timestamp("2024-01-02", t));
    CHECK(t == 1704153600);
    REQUIRE(parse_timestamp("2024-01-02 09:15:00", t));
    CHECK(t == 1704153600 + 9 * 3600 + 15 * 60);
    REQUIRE(parse_timestamp("2024-01-02T09:15:00Z", t));
    CHECK(t == 1704153600 + 9 * 3600 + 15 * 60);
    REQUIRE(parse_timestamp("2024-01-02T09:15:00+05:30", t));  // IST → UTC
    CHECK(t == 1704153600 + 3 * 3600 + 45 * 60);
    REQUIRE(parse_timestamp("02-Jan-2024", t));                // NSE
    CHECK(t == 1704153600);
    REQUIRE(parse_timestamp("01/02/2024", t));                 // US
    CHECK(t == 1704153600);
    REQUIRE(parse_timestamp("02-01-2024", t));                 // DD-MM-YYYY
    CHECK(t == 1704153600);
    REQUIRE(parse_timestamp("25/12/2024", t));                 // unambiguous day-first
    CHECK(t == days_from_civil(2024, 12, 25) * 86400);
    REQUIRE(parse_timestamp("1704153600000", t));              // epoch ms (Binance)
    CHECK(t == 1704153600);
    REQUIRE(parse_timestamp("1704153600", t));
    CHECK(t == 1704153600);
    REQUIRE(parse_timestamp("20240102", t));
    CHECK(t == 1704153600);
    CHECK(!parse_timestamp("not a date", t));
    CHECK(!parse_timestamp("2024-13-01", t));
}

TEST("csv: yahoo finance export") {
    const char* csv =
        "Date,Open,High,Low,Close,Adj Close,Volume\n"
        "2024-01-02,100,105,99,104,103.5,1000\n"
        "2024-01-03,104,106,101,102,101.5,1200\n"
        "2024-01-04,null,null,null,null,null,null\n";
    CsvInfo info;
    auto r = parse_csv(csv, &info);
    REQUIRE(r.ok());
    const Bars& b = r.value();
    CHECK(b.size() == 2);
    CHECK_NEAR(b.close[0], 104, 1e-12);   // uses Close, not Adj Close
    CHECK_NEAR(b.high[1], 106, 1e-12);
    CHECK(info.rows_dropped == 1);
    CHECK(info.had_volume);
}

TEST("csv: newest-first, semicolons, duplicates and BOM") {
    const char* csv =
        "\xEF\xBB\xBF" "date;open;high;low;close;volume\r\n"
        "2024-01-03;2;3;1;2.5;10\r\n"
        "2024-01-02;1;2;0.5;1.5;10\r\n"
        "2024-01-03;2;3;1;2.75;10\r\n";
    CsvInfo info;
    auto r = parse_csv(csv, &info);
    REQUIRE(r.ok());
    const Bars& b = r.value();
    REQUIRE(b.size() == 2);
    CHECK(b.ts[0] < b.ts[1]);
    CHECK_NEAR(b.close[1], 2.75, 1e-12);  // later duplicate wins
    CHECK(info.duplicates == 1);
    CHECK(info.delimiter == ';');
}

TEST("csv: headerless binance klines") {
    const char* csv =
        "1704067200000,42283.58,42554.57,42261.02,42475.23,1271.68,1704070799999,5.4e7,47134,682.3,2.9e7,0\n"
        "1704070800000,42475.23,42775.00,42431.65,42613.56,1196.37,1704074399999,5.1e7,44439,630.1,2.6e7,0\n";
    auto r = parse_csv(csv);
    REQUIRE(r.ok());
    CHECK(r.value().size() == 2);
    CHECK(r.value().ts[0] == 1704067200);
    CHECK_NEAR(r.value().volume[1], 1196.37, 1e-9);
}

TEST("csv: close-only data and repairs") {
    const char* csv = "timestamp,price\n2024-01-01,10\n2024-01-02,11\n";
    auto r = parse_csv(csv);
    REQUIRE(r.ok());
    CHECK_NEAR(r.value().open[1], 11, 1e-12);
    // high below close gets repaired rather than rejected
    auto r2 = parse_csv("date,open,high,low,close\n2024-01-01,10,9,8,12\n");
    REQUIRE(r2.ok());
    CHECK_NEAR(r2.value().high[0], 12, 1e-12);
}

TEST("csv: useful errors") {
    CHECK(!parse_csv("").ok());
    CHECK(!parse_csv("foo,bar\n1,2\n").ok());
    auto r = parse_csv("date,close\nx,y\n");
    REQUIRE(!r.ok());
    CHECK(r.error().message.find("No valid rows") != std::string::npos);
}
