use garmin_fit_extractor_api::model::{
    Analysis, Calories, CurrentUserResponse, Metric, Source, UserProfile, UserStatus,
};

#[test]
fn analysis_serializes_required_nulls_and_fixed_units() {
    let analysis = Analysis::empty("activity.fit");
    let json = serde_json::to_value(&analysis).expect("analysis must serialize");

    assert_eq!(json["schemaVersion"], "1.0.0");
    assert_eq!(json["source"]["fileName"], "activity.fit");
    assert!(json["activity"]["type"].is_null());
    assert!(json["summary"]["calories"]["value"].is_null());
    assert_eq!(json["summary"]["calories"]["unit"], "kcal");
}

#[test]
fn analysis_accepts_pre_chart_normalized_json_with_missing_chart_fields() {
    let mut json =
        serde_json::to_value(Analysis::empty("activity.fit")).expect("analysis must serialize");
    json.as_object_mut()
        .expect("analysis object")
        .remove("samples");
    json["power"]
        .as_object_mut()
        .expect("power object")
        .remove("zones");

    let parsed: Analysis = serde_json::from_value(json).expect("legacy analysis must parse");
    assert!(parsed.samples.is_empty());
    assert!(parsed.power.zones.is_empty());
}

#[test]
fn analysis_rejects_an_incompatible_schema_version() {
    let value = serde_json::json!({
        "schemaVersion": "2.0.0",
        "source": { "fileName": "activity.fit" }
    });

    assert!(serde_json::from_value::<Analysis>(value).is_err());
}

#[test]
fn metric_and_calories_keep_explicit_null_values() {
    let metric = Metric {
        value: None,
        unit: "meters".into(),
    };
    let calories = Calories {
        value: None,
        unit: "kcal".into(),
    };

    assert_eq!(
        serde_json::to_value(metric).unwrap(),
        serde_json::json!({"value": null, "unit": "meters"})
    );
    assert_eq!(
        serde_json::to_value(calories).unwrap(),
        serde_json::json!({"value": null, "unit": "kcal"})
    );
}

#[test]
fn source_is_camel_cased() {
    assert_eq!(
        serde_json::to_value(Source {
            file_name: "activity.fit".into()
        })
        .unwrap(),
        serde_json::json!({"fileName": "activity.fit"})
    );
}

#[test]
fn current_user_serializes_with_camel_case_profile_fields() {
    let user = CurrentUserResponse {
        user: Some(UserProfile {
            id: uuid::Uuid::from_u128(1),
            email: "alice@example.test".into(),
            display_name: Some("Alice".into()),
            status: UserStatus::Approved,
            privacy_version: None,
            privacy_consent_required: true,
            race_editor: false,
        }),
    };

    assert_eq!(
        serde_json::to_value(user).unwrap(),
        serde_json::json!({
            "user": {
                "id": "00000000-0000-0000-0000-000000000001",
                "email": "alice@example.test",
                "displayName": "Alice",
                "status": "Approved",
                "privacyVersion": null,
                "privacyConsentRequired": true,
                "raceEditor": false
            }
        })
    );
}
