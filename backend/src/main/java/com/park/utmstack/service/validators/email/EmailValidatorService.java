package com.park.utmstack.service.validators.email;

import com.park.utmstack.domain.UtmConfigurationParameter;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.validation.Errors;
import org.springframework.validation.Validator;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

@Service
public class EmailValidatorService implements Validator {

    public static final String EMAIL_LIST_REGEXP =
            "^(?:\\s*|\\s*[a-zA-Z0-9._%+-]+@(?:[a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,}(?:\\s*,\\s*[a-zA-Z0-9._%+-]+@(?:[a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,})*\\s*)$";

    private static final Pattern SINGLE_EMAIL_PATTERN =
            Pattern.compile("^[a-zA-Z0-9._%+-]+@(?:[a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,}$");

    @Override
    public boolean supports(Class<?> clazz) {
        return UtmConfigurationParameter.class.equals(clazz);
    }

    @Override
    public void validate(Object target, Errors errors) {
        UtmConfigurationParameter parameter = (UtmConfigurationParameter) target;
        String regex = parameter.getConfParamRegexp();
        if (!StringUtils.hasText(regex)) {
            return;
        }

        String value = parameter.getConfParamValue();
        if (!StringUtils.hasText(value)) {
            if (Boolean.TRUE.equals(parameter.getConfParamRequired())) {
                errors.rejectValue(
                        "confParamValue",
                        "customValidation.name.required",
                        String.format("%s is required", parameter.getConfParamShort())
                );
            }
            return;
        }

        Pattern pattern = Pattern.compile(regex);
        if (!pattern.matcher(value).matches()) {
            errors.rejectValue(
                    "confParamValue",
                    "customValidation.name.invalidFormat",
                    String.format("Invalid %s", parameter.getConfParamShort())
            );
        }
    }

    public static List<String> parseEmailList(String raw) {
        if (!StringUtils.hasText(raw)) {
            return Collections.emptyList();
        }
        return Arrays.stream(raw.split(","))
                .map(String::trim)
                .filter(entry -> SINGLE_EMAIL_PATTERN.matcher(entry).matches())
                .toList();
    }

    public static String normalizeEmailList(String raw) {
        List<String> emails = parseEmailList(raw);
        return emails.isEmpty() ? "" : String.join(", ", emails);
    }
}
