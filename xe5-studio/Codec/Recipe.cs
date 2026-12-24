using System.Text.Json;
using System.Text.Json.Serialization;

namespace XE5Studio.Codec;

/// Shared recipe shape (see API.md). Every field may be null = unknown / not set.
public sealed class Recipe
{
    [JsonPropertyName("id")] public string? Id { get; set; }
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("filmSim")] public string? FilmSim { get; set; }
    [JsonPropertyName("monoWC")] public int? MonoWC { get; set; }
    [JsonPropertyName("monoMG")] public int? MonoMG { get; set; }
    [JsonPropertyName("grainRoughness")] public string? GrainRoughness { get; set; }
    [JsonPropertyName("grainSize")] public string? GrainSize { get; set; }
    [JsonPropertyName("colorChrome")] public string? ColorChrome { get; set; }
    [JsonPropertyName("colorChromeFxBlue")] public string? ColorChromeFxBlue { get; set; }
    [JsonPropertyName("smoothSkin")] public string? SmoothSkin { get; set; }
    [JsonPropertyName("wbMode")] public string? WbMode { get; set; }
    [JsonPropertyName("kelvin")] public int? Kelvin { get; set; }
    [JsonPropertyName("wbRed")] public int? WbRed { get; set; }
    [JsonPropertyName("wbBlue")] public int? WbBlue { get; set; }
    [JsonPropertyName("dynamicRange")] public string? DynamicRange { get; set; }
    [JsonPropertyName("dRangePriority")] public string? DRangePriority { get; set; }
    [JsonPropertyName("highlight")] public double? Highlight { get; set; }
    [JsonPropertyName("shadow")] public double? Shadow { get; set; }
    [JsonPropertyName("color")] public double? Color { get; set; }
    [JsonPropertyName("sharpness")] public double? Sharpness { get; set; }
    [JsonPropertyName("highIsoNR")] public int? HighIsoNR { get; set; }
    [JsonPropertyName("clarity")] public double? Clarity { get; set; }
    [JsonPropertyName("tags")] public List<string>? Tags { get; set; }
    [JsonPropertyName("notes")] public string? Notes { get; set; }
    [JsonPropertyName("source")] public string? Source { get; set; }
    [JsonPropertyName("createdAt")] public long? CreatedAt { get; set; }
    [JsonPropertyName("updatedAt")] public long? UpdatedAt { get; set; }
    /// Raw camera codes as read ("D192": 17), signed int16 values. Kept so unknown codes round-trip.
    [JsonPropertyName("raw")] public Dictionary<string, int>? Raw { get; set; }

    // Optional extras (Fuji X Weekly imports). Omitted from JSON when null.
    [JsonPropertyName("sourceUrl"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? SourceUrl { get; set; }
    [JsonPropertyName("image"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Image { get; set; }
    [JsonPropertyName("sensor"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Sensor { get; set; }
    [JsonPropertyName("iso"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Iso { get; set; }
    [JsonPropertyName("exposureCompensation"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? ExposureCompensation { get; set; }
    [JsonPropertyName("toning"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Toning { get; set; }

    /// Any other properties the UI sends are preserved.
    [JsonExtensionData] public Dictionary<string, JsonElement>? Extra { get; set; }

    public Recipe Clone() => JsonSerializer.Deserialize<Recipe>(JsonSerializer.Serialize(this))!;
}
