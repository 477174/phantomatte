def test_import_phantomatte():
    import phantomatte
    assert phantomatte is not None


def test_import_pipeline():
    from phantomatte.pipeline import RecolorExtractionPipeline
    assert RecolorExtractionPipeline is not None
