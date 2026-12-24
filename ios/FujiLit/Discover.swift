import Foundation
import SwiftUI

// MARK: - Model + Fuji X Weekly search

struct WebRecipe: Identifiable, Hashable {
    let id: Int
    let title: String
    let url: URL
    let date: Date?
    let imageURL: URL?
    let settings: [Setting]

    struct Setting: Hashable {
        let label: String
        let value: String
    }

    var filmSimulation: String? {
        settings.first { $0.label.lowercased() == "film simulation" }?.value
    }
}

enum FujiXWeekly {
    private struct Response: Decodable {
        let posts: [Post]
    }

    private struct Post: Decodable {
        let ID: Int
        let title: String
        let URL: String
        let date: String?
        let content: String?
    }

    /// Some searches fan out into several related terms.
    static func terms(for query: String) -> [String] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if q.lowercased().contains("snowboard") {
            return ["snow", "winter", "ski", "mountain"]
        }
        return [q]
    }

    static func search(_ query: String) async throws -> [WebRecipe] {
        let searchTerms = FujiXWeekly.terms(for: query)
        var merged: [Int: WebRecipe] = [:]
        try await withThrowingTaskGroup(of: [WebRecipe].self) { group in
            for term in searchTerms {
                group.addTask { try await FujiXWeekly.fetch(term) }
            }
            for try await batch in group {
                for recipe in batch { merged[recipe.id] = recipe }
            }
        }
        return merged.values.sorted { ($0.date ?? .distantPast) > ($1.date ?? .distantPast) }
    }

    private static func fetch(_ term: String) async throws -> [WebRecipe] {
        var comps = URLComponents(string: "https://public-api.wordpress.com/rest/v1.1/sites/fujixweekly.com/posts/")!
        comps.queryItems = [
            URLQueryItem(name: "search", value: term),
            URLQueryItem(name: "number", value: "20"),
            URLQueryItem(name: "fields", value: "ID,title,URL,date,content"),
        ]
        let (data, response) = try await URLSession.shared.data(from: comps.url!)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw URLError(.badServerResponse)
        }
        let decoded = try JSONDecoder().decode(Response.self, from: data)
        let iso = ISO8601DateFormatter()
        return decoded.posts.compactMap { post -> WebRecipe? in
            guard let url = URL(string: post.URL) else { return nil }
            let html = post.content ?? ""
            return WebRecipe(
                id: post.ID,
                title: HTMLText.decodeEntities(post.title),
                url: url,
                date: post.date.flatMap { iso.date(from: $0) },
                imageURL: HTMLText.firstImage(in: html),
                settings: RecipeParser.parse(HTMLText.plainLines(html))
            )
        }
    }
}

// MARK: - HTML → text

enum HTMLText {
    static func firstImage(in html: String) -> URL? {
        guard let regex = try? NSRegularExpression(pattern: "<img[^>]*?\\ssrc=[\"']([^\"']+)[\"']", options: .caseInsensitive),
              let match = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let range = Range(match.range(at: 1), in: html) else { return nil }
        return URL(string: decodeEntities(String(html[range])))
    }

    static func plainLines(_ html: String) -> [String] {
        var text = html
        for tag in ["<br>", "<br/>", "<br />", "</p>", "</li>", "</h1>", "</h2>", "</h3>", "</h4>", "</div>"] {
            text = text.replacingOccurrences(of: tag, with: "\n", options: .caseInsensitive)
        }
        text = text.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        text = decodeEntities(text).replacingOccurrences(of: "\u{00A0}", with: " ")
        return text.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
    }

    static func decodeEntities(_ s: String) -> String {
        guard s.contains("&") else { return s }
        var out = s
        let named = ["&amp;": "&", "&nbsp;": " ", "&quot;": "\"", "&apos;": "'", "&lt;": "<", "&gt;": ">",
                     "&ndash;": "–", "&mdash;": "—", "&rsquo;": "’", "&lsquo;": "‘", "&rdquo;": "”",
                     "&ldquo;": "“", "&hellip;": "…"]
        for (k, v) in named { out = out.replacingOccurrences(of: k, with: v) }
        // Numeric entities: &#8217; and &#x2019;
        guard let regex = try? NSRegularExpression(pattern: "&#(x?)([0-9a-fA-F]+);") else { return out }
        let ns = out as NSString
        var result = ""
        var last = 0
        for m in regex.matches(in: out, range: NSRange(location: 0, length: ns.length)) {
            result += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let isHex = m.range(at: 1).length > 0
            let digits = ns.substring(with: m.range(at: 2))
            if let code = UInt32(digits, radix: isHex ? 16 : 10), let scalar = Unicode.Scalar(code) {
                result.unicodeScalars.append(scalar)
            } else {
                result += ns.substring(with: m.range)
            }
            last = m.range.location + m.range.length
        }
        result += ns.substring(from: last)
        return result
    }
}

// MARK: - Recipe block parser

enum RecipeParser {
    /// Finds the "Film Simulation: …" line, then keeps the consecutive "Label: value" lines after it.
    static func parse(_ lines: [String]) -> [WebRecipe.Setting] {
        guard let start = lines.firstIndex(where: { $0.lowercased().hasPrefix("film simulation:") }) else { return [] }
        var settings: [WebRecipe.Setting] = []
        for line in lines[start...] {
            guard let setting = split(line) else { break }
            settings.append(setting)
            if settings.count >= 24 { break }
        }
        return settings
    }

    private static func split(_ line: String) -> WebRecipe.Setting? {
        guard line.count <= 120, let colon = line.firstIndex(of: ":") else { return nil }
        let label = line[..<colon].trimmingCharacters(in: .whitespaces)
        let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        let allowed = CharacterSet.letters.union(.whitespaces).union(CharacterSet(charactersIn: "-+./&()"))
        guard (2...40).contains(label.count),
              label.first?.isLetter == true,
              label.unicodeScalars.allSatisfy({ allowed.contains($0) }),
              !value.isEmpty else { return nil }
        return WebRecipe.Setting(label: label, value: value)
    }
}

// MARK: - Views

struct DiscoverView: View {
    @State private var query = ""
    @State private var results: [WebRecipe] = []
    @State private var isLoading = false
    @State private var errorText: String?
    @State private var lastSearch = ""

    var body: some View {
        NavigationStack {
            List {
                if let errorText {
                    Section {
                        Label(errorText, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.red)
                    }
                }
                if results.isEmpty && !isLoading && errorText == nil {
                    Section {
                        VStack(alignment: .leading, spacing: 8) {
                            Label(lastSearch.isEmpty ? "Search Fuji X Weekly" : "No posts found",
                                  systemImage: "magnifyingglass")
                                .font(.headline)
                            Text(lastSearch.isEmpty
                                 ? "Try a look or a place, like “kodachrome”, “night” or “snowboarding”."
                                 : "Try a broader word than “\(lastSearch)”.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 6)
                    }
                }
                if !results.isEmpty {
                    Section {
                        ForEach(results) { recipe in
                            NavigationLink(value: recipe) {
                                WebRecipeRow(recipe: recipe)
                            }
                        }
                    } header: {
                        if FujiXWeekly.terms(for: lastSearch).count > 1 {
                            Text("Searched " + FujiXWeekly.terms(for: lastSearch).joined(separator: ", "))
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .overlay {
                if isLoading { ProgressView("Searching…") }
            }
            .navigationTitle("Discover")
            .navigationDestination(for: WebRecipe.self) { WebRecipeDetail(recipe: $0) }
            .searchable(text: $query, prompt: "Recipes, looks, places")
            .onSubmit(of: .search) { Task { await runSearch() } }
        }
    }

    @MainActor
    private func runSearch() async {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty else { return }
        isLoading = true
        errorText = nil
        lastSearch = term
        do {
            results = try await FujiXWeekly.search(term)
        } catch {
            results = []
            errorText = "Search failed: \(error.localizedDescription)"
        }
        isLoading = false
    }
}

struct PostImage: View {
    let url: URL?
    var height: CGFloat = 160

    var body: some View {
        AsyncImage(url: url) { phase in
            if let image = phase.image {
                image.resizable().scaledToFill()
            } else {
                Rectangle().fill(.quaternary)
                    .overlay(Image(systemName: "photo").foregroundStyle(.secondary))
            }
        }
        .frame(height: height)
        .frame(maxWidth: .infinity)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

struct WebRecipeRow: View {
    let recipe: WebRecipe

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            PostImage(url: recipe.imageURL)
            Text(recipe.title)
                .font(.headline)
            HStack(spacing: 6) {
                if let sim = recipe.filmSimulation {
                    Label(sim, systemImage: "film")
                } else {
                    Label("No recipe block", systemImage: "doc.text")
                }
                if let date = recipe.date {
                    Text(date, format: .dateTime.year().month().day())
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
    }
}

struct WebRecipeDetail: View {
    let recipe: WebRecipe

    var body: some View {
        List {
            Section {
                PostImage(url: recipe.imageURL, height: 220)
                    .listRowInsets(EdgeInsets())
            }
            if recipe.settings.isEmpty {
                Section {
                    Text("This post has no “Film Simulation:” settings block. Open the post to read it.")
                        .foregroundStyle(.secondary)
                }
            } else {
                Section("Settings") {
                    ForEach(recipe.settings, id: \.self) { setting in
                        LabeledContent(setting.label, value: setting.value)
                    }
                }
            }
            Section {
                Link(destination: recipe.url) {
                    Label("Read on Fuji X Weekly", systemImage: "safari")
                }
                ShareLink(item: recipe.url) {
                    Label("Share post", systemImage: "square.and.arrow.up")
                }
            } footer: {
                Text("Recipe by Ritchie Roesch, fujixweekly.com")
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(recipe.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
